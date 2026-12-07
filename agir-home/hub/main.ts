/**
 * Agir Hub – körs i huset (t.ex. på samma dator som Home Assistant) och sköter hemmet dygnet runt,
 * även när ingen telefon har appen öppen:
 *   scheman och väckning, automationer (tid, solnedgång, billig el, läcka, dörr), smart laddning,
 *   Eko-värme efter elpriset, autolåsning, larm vid rörelse, läcka och olåst dörr (push till hushållet).
 *
 * Starta:  AGIR_CLOUD=https://<projekt>.supabase.co/functions/v1 AGIR_HUB_TOKEN=… HA_URL=http://homeassistant.local:8123 HA_TOKEN=… AGIR_MAP='{"l1":"light.tak"}' node agir-hub.mjs
 * Hubbnyckeln och kartan visas under Konto → Agir Hub i appen.
 * AGIR_CLOUD krävs (ingen standardadress). Home Assistant-tillägget sätter produktionsadressen i sin Dockerfile.
 */
import { HomeAssistantAdapter } from '../src/devices/homeAssistantAdapter';
import type { AlarmMode, DeviceState, DeviceStates } from '../src/devices/types';
import { isLightLike, PLACEMENTS, roomById, type Placement } from '../src/home/model';
import { HOME_SCENES, LIGHT_SCENES, type Scene } from '../src/home/scenes';
import { husLage, varningar, type HusLage, type Narvaro } from '../src/agir/smart';

import { existsSync, readFileSync, writeFileSync } from 'node:fs';

// Som Home Assistant-tillägg kommer inställningarna från /data/options.json och Home Assistant nås via Supervisor.
const OPT: { hub_token?: string; map?: string; name?: string } = existsSync('/data/options.json') ? JSON.parse(readFileSync('/data/options.json', 'utf8')) : {};
const SUP = process.env.SUPERVISOR_TOKEN;
/** Hubbens version. Skrivs i Händelser när hubben startar, så att man kan se vilka hem som kör vilken hubb. */
export const HUB_VERSION = '1.1.0';
// Ingen standardadress: utan AGIR_CLOUD startar hubben inte (fail closed).
const CLOUD = (process.env.AGIR_CLOUD ?? '').replace(/\/$/, '');
const TOKEN = OPT.hub_token || process.env.AGIR_HUB_TOKEN || '';
const HA_URL = (process.env.HA_URL || (SUP ? 'http://supervisor/core' : '')).replace(/\/$/, '');
const HA_TOKEN = process.env.HA_TOKEN || SUP || '';
const NAME = OPT.name || process.env.AGIR_HUB_NAME || 'Agir Hub';
let MAP: Record<string, string> = {};
try { MAP = JSON.parse(OPT.map || process.env.AGIR_MAP || '{}'); } catch { /* tom karta */ }
if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/functions\/v1$/.test(CLOUD)) {
  console.error('Saknar eller fel AGIR_CLOUD (https://<projekt>.supabase.co/functions/v1). Ingen standardadress används.');
  process.exit(1);
}
if (!TOKEN || !HA_URL || !HA_TOKEN) {
  console.error('Saknar hubbnyckel eller Home Assistant (HA_URL/HA_TOKEN). Se Konto → Agir Hub i appen.');
  process.exit(1);
}

const log = (...a: unknown[]) => console.log(new Date().toLocaleTimeString('sv-SE'), ...a);
/** Skrivs i loggen och i Händelser i hushållets alla telefoner. */
function hand(cat: 'sak' | 'klim' | 'energi' | 'agir', title: string, sub = '') {
  log(title, sub);
  void fetch(`${CLOUD}/agir-hub`, { method: 'POST', headers: { 'x-agir-hub': TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'log', cat, title, sub }) }).catch(() => {});
}
const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/* ---------- hushållets inställningar från molnet ---------- */

interface Automation { id: string; name: string; on: boolean; when?: string; dos?: string[]; days?: number[] }
interface Schedule { id: string; name: string; on: boolean; targets: string[]; value: number; start: string; stop?: string; days: number[]; fade?: number }
interface Shared {
  alarm?: AlarmMode; automations?: Automation[]; schedules?: Schedule[]; customScenes?: Scene[]; extra?: Placement[];
  place?: { lat: number; lon: number } | null; region?: string; comfort?: number; runner?: string | null;
  /** Agir-enhet → Home Assistant-entitet, delad från telefonen som kopplade Home Assistant. */
  haMap?: Record<string, string>;
  /** Inställningar som bara finns i appen: laddläge, rörelsevaktens tid m.m. (Agir-id → del av enhetens läge). */
  local?: Record<string, Partial<DeviceState>>;
  buttons?: Record<string, { single: string; double: string; long: string }>;
  simulera?: boolean;
  autoNarvaro?: boolean;
}
let shared: Shared = {};
interface Kod { id: string; label: string; code: string; slot: number; valid_until: string | null; status: string }
let koder: Kod[] = [];
let narvaro: Narvaro[] = [];
let householdName = '';

async function cloud(method: 'GET' | 'POST', body?: unknown) {
  const r = await fetch(`${CLOUD}/agir-hub`, { method, headers: { 'x-agir-hub': TOKEN, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`Agir-molnet svarade ${r.status}: ${await r.text()}`);
  return r.json();
}
async function hamta() {
  const j = await cloud('GET') as { name: string; data: Shared; codes?: Kod[]; presence?: Narvaro[] };
  shared = j.data ?? {};
  koder = j.codes ?? [];
  narvaro = j.presence ?? [];
  householdName = j.name;
}
async function push(kind: string, title: string, body: string, url = '/') {
  try {
    await fetch(`${CLOUD}/agir-push`, { method: 'POST', headers: { 'x-agir-hub': TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, title, body, url }) });
  } catch (e) { log('Push misslyckades', e); }
}

/* ---------- enheterna i Home Assistant ---------- */

const placements = () => [...PLACEMENTS, ...(shared.extra ?? [])];
const placement = (id: string) => placements().find((p) => p.id === id);
let ha!: HomeAssistantAdapter;
let devices: DeviceStates = {};
let alarm: AlarmMode = 'off';
const real = (id: string) => id in MAP;
/** Larmläget: från Home Assistants larmpanel om en är kopplad, annars det man valt i appen. */
const larmLage = (): AlarmMode => ('alarm' in MAP ? alarm : (shared.alarm ?? 'off'));
/** Hubben kör hushållet – annars har en telefon tagit över och då gör hubben ingenting (inga dubbla notiser). */
const jagKor = () => !shared.runner || shared.runner === 'hub';

/** Ett lås: dess läge rapporteras bara när Home Assistant säger att låset faktiskt ändrats – aldrig för att det beordrats. */
const arLas = (id: string) => placement(id)?.kind === 'lock' || (MAP[id] ?? '').startsWith('lock.');
async function set(id: string, patch: Partial<DeviceState>): Promise<boolean> {
  if (!real(id)) return false;
  try {
    await ha.setDevice(id, patch);
    if (!arLas(id)) { devices[id] = { ...devices[id], ...patch }; rapportera(id); }
    return true;
  } catch (e) { log('Kunde inte styra', id, String(e)); return false; }
}

/* ---------- realtid: lägen till telefonerna och kommandon från dem ---------- */

const attRapportera = new Set<string>();
let rapportTimer: NodeJS.Timeout | undefined;
/** Enhetens nya läge till alla telefoner (samlat, högst var 300:e ms). */
function rapportera(id: string) {
  attRapportera.add(id);
  rapportTimer ??= setTimeout(() => {
    rapportTimer = undefined;
    const rows = [...attRapportera].filter((x) => devices[x]).map((device_id) => { const { timerUntil: _t, ...state } = devices[device_id]; void _t; return { device_id, state }; });
    attRapportera.clear();
    if (rows.length) void cloud('POST', { action: 'states', rows }).catch((e) => log('Realtid:', String(e)));
  }, 300);
}
/**
 * Kommandon från telefoner som inte själva når Home Assistant (var 2:a sekund).
 * Molnet lämnar bara ut kommandon som servern godkänt (rätt hushåll, medlem som fortfarande får, inom tidsfönstret,
 * med bekräftelse för upplåsning). Hubben rapporterar sedan hur det gick.
 */
async function kommandon() {
  if (!jagKor()) return;
  const j = await cloud('POST', { action: 'commands', name: NAME }).catch(() => null) as { commands?: { id: number; device_id: string; patch: Partial<DeviceState>; expires_at?: string }[] } | null;
  const results: { id: number; ok: boolean; error?: string }[] = [];
  for (const k of j?.commands ?? []) {
    if (!real(k.device_id)) { results.push({ id: k.id, ok: false, error: 'not_connected' }); continue; }
    // Ett kritiskt kommando som hann gå ut (t.ex. upplåsning efter 60 s) utförs inte.
    if (k.expires_at && Date.parse(k.expires_at) < Date.now()) { results.push({ id: k.id, ok: false, error: 'expired' }); continue; }
    results.push({ id: k.id, ok: await set(k.device_id, k.patch), error: 'unavailable' });
  }
  if (results.length) await cloud('POST', { action: 'ack', results: results.map((r) => (r.ok ? { id: r.id, ok: true } : r)) }).catch((e) => log('Kvittens:', String(e)));
}
const setMany = (patches: Record<string, Partial<DeviceState>>) => Promise.all(Object.entries(patches).map(([id, p]) => set(id, p)));
const sceneById = (id: string) => [...(shared.customScenes ?? []), ...HOME_SCENES, ...LIGHT_SCENES].find((s) => s.id === id);
async function applyScene(sc: Scene) {
  const others = sc.offOthers ? Object.fromEntries(placements().filter((p) => isLightLike(p) && !(p.id in sc.patches)).map((p) => [p.id, { on: false }])) : {};
  await setMany({ ...others, ...sc.patches });
  if (sc.alarm && sc.alarm !== larmLage() && 'alarm' in MAP) { try { await ha.setAlarm(sc.alarm); alarm = sc.alarm; } catch { /* larm saknas */ } }
  if (sc.eco) await setMany(Object.fromEntries(placements().filter((p) => p.kind === 'heat').map((p) => [p.id, { mode: 'eco' as const }])));
  hand('agir', `Scenen ${sc.label} startade`, 'Av Agir Hub.');
}

/* ---------- elpris och sol ---------- */

const prisCache = new Map<string, number[] | null>();
async function dygnspris(d: Date) {
  const ymd = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const key = `${ymd}_${shared.region ?? 'SE3'}`;
  if (prisCache.get(key)) return prisCache.get(key)!;
  const r = await fetch(`https://www.elprisetjustnu.se/api/v1/prices/${key}.json`);
  if (!r.ok) return null; // Morgondagens priser publiceras runt 13.
  const rows = await r.json() as { SEK_per_kWh: number; time_start: string }[];
  const sum = Array(24).fill(0), n = Array(24).fill(0);
  for (const x of rows) { const h = new Date(x.time_start).getHours(); sum[h] += x.SEK_per_kWh; n[h]++; }
  const hours = sum.map((v, h) => (n[h] ? v / n[h] : NaN));
  if (prisCache.size > 6) prisCache.clear();
  prisCache.set(key, hours);
  return hours;
}
/**
 * Är vi i de billigaste tre sammanhängande timmarna framåt (idag och i morgon när de finns)?
 * Samma regel som appen, så att det inte spelar någon roll om hubben eller en telefon kör.
 */
function billigNu(idag: number[], imorgon: number[] | null, h0: number) {
  const seq: number[] = [];
  for (let h = h0; h < 24; h++) seq.push(idag[h]);
  for (let h = 0; seq.length < 24; h++) seq.push(imorgon && !Number.isNaN(imorgon[h]) ? imorgon[h] : idag[h]);
  const pris = seq.map((x, i) => (Number.isNaN(x) ? idag[(h0 + i) % 24] : x));
  let best = 0, bestAvg = Infinity;
  for (let i = 0; i + 3 <= pris.length; i++) { const a = (pris[i] + pris[i + 1] + pris[i + 2]) / 3; if (a < bestAvg - 1e-9) { bestAvg = a; best = i; } }
  return best === 0;
}
function solTid(d: Date, rise: boolean) {
  const lat = shared.place?.lat ?? 59.33, lon = shared.place?.lon ?? 18.07, rad = Math.PI / 180;
  const N = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 86400000);
  const lngHour = lon / 15, t = N + ((rise ? 6 : 18) - lngHour) / 24, M = 0.9856 * t - 3.289;
  const L = (M + 1.916 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 282.634 + 360) % 360;
  let RA = ((Math.atan(0.91764 * Math.tan(L * rad)) / rad) + 360) % 360;
  RA = (RA + Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90) / 15;
  const sinDec = 0.39782 * Math.sin(L * rad), cosDec = Math.cos(Math.asin(sinDec));
  const cosH = (Math.cos(90.833 * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad));
  if (cosH > 1 || cosH < -1) return rise ? '08:00' : '16:00';
  const H = (rise ? 360 - Math.acos(cosH) / rad : Math.acos(cosH) / rad) / 15;
  const UT = (((H + RA - 0.06571 * t - 6.622 - lngHour) % 24) + 24) % 24;
  return hm(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) + UT * 3600000));
}
const resolveAt = (spec: string, d: Date) => (spec.startsWith('time:') ? spec.slice(5) : spec === 'sunset' ? solTid(d, false) : spec === 'sunrise' ? solTid(d, true) : null);

/* ---------- automationer ---------- */

const SEED: Record<string, { when: string; dos: string[] }> = {
  a1: { when: 'time:23:00', dos: ['scene:natt'] }, a2: { when: 'leave', dos: ['las'] }, a3: { when: 'cheap', dos: ['cheap'] },
  a4: { when: 'leak', dos: ['water-off'] }, a5: { when: 'sun', dos: ['ute'] },
};
const rule = (a: Automation) => (a.when ? { when: a.when, dos: a.dos ?? [] } : SEED[a.id]);

async function runAction(d: string) {
  const P = placements();
  const first = (k: string) => P.find((p) => p.kind === k);
  if (d.startsWith('scene:')) { const sc = sceneById(d.slice(6)); if (sc) await applyScene(sc); return; }
  if (d.startsWith('plug-off:')) return set(d.slice(9), { on: false });
  switch (d) {
    default:
      if (d.startsWith('on:')) { const [, id, v] = d.split(':'); const p = P.find((x) => x.id === id); if (p) await set(id, { on: true, ...(v && isLightLike(p) ? { value: Number(v) } : {}) }); return; }
      break;
    case 'hall': { const l = P.find((p) => p.room === 'entre' && isLightLike(p)); if (l) await set(l.id, { on: true, value: 60 }); return; }
    case 'ute': await Promise.all(P.filter((p) => p.room === 'altan' && (p.kind === 'relay' || isLightLike(p))).map((p) => set(p.id, { on: true }))); return;
    case 'varme': await Promise.all(P.filter((p) => p.kind === 'heat').map((p) => { const st = devices[p.id]; const c = shared.comfort ?? 21.5; return st && st.value < c ? set(p.id, { on: true, mode: 'comfort', value: c }) : null; })); return;
    case 'pers': await Promise.all(P.filter((p) => p.kind === 'blind').map((p) => set(p.id, { on: true, value: 0 }))); return;
    case 'musik': { const m = first('media'); if (m) await set(m.id, { on: true }); return; }
    case 'las': { const l = first('lock'); if (l && !devices[l.id]?.on) await set(l.id, { on: true }); return; }
    case 'water-off': await Promise.all(P.filter((p) => p.kind === 'leak').map((p) => set(p.id, { on: false }))); return;
    case 'wake': await Promise.all(P.filter((p) => p.room === 'sov' && isLightLike(p)).map((p) => set(p.id, { on: true, value: 30, tone: 'auto' }))); return;
    case 'cheap': { const c = first('charger'); if (c && devices[c.id]?.on) await set(c.id, { charging: true }); return; }
  }
}
const lastRun = new Map<string, number>();
async function trigger(event: string) {
  for (const a of shared.automations ?? []) {
    const r = rule(a);
    if (!a.on || !r || r.when !== event) continue;
    if (a.days && !a.days.includes(new Date().getDay())) continue;
    if (Date.now() - (lastRun.get(a.id) ?? 0) < 90000) continue;
    lastRun.set(a.id, Date.now());
    hand('agir', `Automation: ${a.name}`, 'Kördes av Agir Hub.');
    for (const d of r.dos) await runAction(d);
  }
}

/* ---------- händelser från Home Assistant ---------- */

const larmSent = new Map<string, number>();
let autoLock: NodeJS.Timeout | undefined;
let unlockedSince: number | null = null, unlockedSent = false;
const motionLit = new Map<string, string[]>();
const motionOff = new Map<string, NodeJS.Timeout>();
const heatPaused = new Map<string, { id: string; mode: DeviceState['mode'] }[]>();
const lyssna = () => ha.subscribe((e) => {
  if (e.type === 'alarm') { alarm = e.mode; return; }
  if (e.type !== 'device') return;
  const before = devices[e.id];
  devices[e.id] = { ...before, ...e.state };
  rapportera(e.id);
  const p = placement(e.id);
  if (!p || !jagKor()) return;
  const rum = (roomById(p.room)?.name ?? '').toLowerCase();
  if (p.kind === 'leak' && e.state.alert && !before?.alert) {
    void trigger('leak');
    hand('sak', 'Vattenläcka', `${rum} · läckagevakten larmar.`);
    void push('lacka', `Vattenläcka i ${rum}`, 'Läckagevakten larmar. Agir stänger vattnet om automationen är på.', '/sakerhet');
  }
  const larma = (vad: string) => {
    if (Date.now() - (larmSent.get(p.room) ?? 0) < 10 * 60000) return;
    larmSent.set(p.room, Date.now());
    hand('sak', 'Larmet går', `${vad} i ${rum} medan huset är larmat.`);
    void push('larm', 'Larmet går', `${vad} i ${rum} medan huset är larmat.`, '/sakerhet');
  };
  const rorelse = p.kind === 'motion' && e.state.lastMotion && e.state.lastMotion !== before?.lastMotion;
  if (rorelse && larmLage() === 'full') larma('Rörelse');
  if (rorelse) void tandVidRorelse(p.id, p.room, e.state.lux);
  if (p.kind === 'window' && before && before.on !== e.state.on) {
    if (!e.state.on && larmLage() !== 'off') larma(`${p.name} öppnades`);
    void fonsterVarme(p.room, p.name, !e.state.on);
  }
  // En riktig knapp trycktes.
  if (p.kind === 'button' && e.state.lastPress && before?.lastPress && e.state.lastPress !== before.lastPress) void tryck(p.id, p.room, e.state.press ?? 'single');
  if (p.kind === 'lock' && before?.on && !e.state.on) {
    void trigger('door');
    clearTimeout(autoLock);
    autoLock = setTimeout(() => { if (!devices[e.id]?.on) { hand('sak', 'Ytterdörren låstes', 'Agir Hub låste två minuter efter att den låstes upp.'); void set(e.id, { on: true }); } }, 120000);
  }
});

/** Rörelsevakten: tänd rummet när det är mörkt och alla lampor är släckta, släck efter vald tid utan rörelse. */
async function tandVidRorelse(id: string, room: string, lux?: number) {
  const inst = shared.local?.[id] ?? {};
  if (inst.on === false) return;
  const h = new Date().getHours();
  const dark = h >= 16 || h < 8 || (lux ?? 100) < 20;
  const lampor = placements().filter((x) => x.room === room && isLightLike(x) && real(x.id));
  if (dark && lampor.length && lampor.every((l) => !devices[l.id]?.on)) {
    const natt = h >= 23 || h < 6;
    await setMany(Object.fromEntries(lampor.map((l) => [l.id, { on: true, value: natt ? 8 : 70 }])));
    motionLit.set(room, lampor.map((l) => l.id));
  }
  const lit = motionLit.get(room);
  if (!lit) return;
  clearTimeout(motionOff.get(room));
  motionOff.set(room, setTimeout(() => { void setMany(Object.fromEntries(lit.map((l) => [l, { on: false }]))); motionLit.delete(room); }, Math.max(1, Number(inst.value ?? 2)) * 60000));
}
/** Fönster öppet: pausa golvvärmen i rummet tills det stängs. */
async function fonsterVarme(room: string, namn: string, open: boolean) {
  const heat = placements().filter((x) => x.room === room && x.kind === 'heat' && real(x.id));
  if (open) {
    const on = heat.filter((h) => devices[h.id]?.on && devices[h.id]?.mode !== 'off');
    if (!on.length || heatPaused.has(room)) return;
    heatPaused.set(room, on.map((h) => ({ id: h.id, mode: devices[h.id]?.mode })));
    await setMany(Object.fromEntries(on.map((h) => [h.id, { mode: 'off' as const }])));
    hand('energi', `Värmen pausad i ${roomById(room)?.def ?? ''}`, `${namn} är öppet.`);
  } else {
    const was = heatPaused.get(room);
    if (!was) return;
    heatPaused.delete(room);
    await setMany(Object.fromEntries(was.map((h) => [h.id, { mode: h.mode ?? ('comfort' as const) }])));
    hand('energi', `Värmen på igen i ${roomById(room)?.def ?? ''}`, `${namn} stängdes.`);
  }
}
/** Ett tryck på en trådlös knapp: det som är kopplat i appen (Knappar). */
async function tryck(id: string, room: string, press: 'single' | 'double' | 'long') {
  const a = shared.buttons?.[id]?.[press] ?? (press === 'single' ? 'toggle' : '');
  if (!a) return;
  if (a === 'toggle') {
    const lampor = placements().filter((x) => x.room === room && isLightLike(x) && real(x.id));
    const nagonPa = lampor.some((l) => devices[l.id]?.on);
    await setMany(Object.fromEntries(lampor.map((l) => [l.id, { on: !nagonPa, value: devices[l.id]?.value || 70 }])));
  } else if (a === 'allt-av') {
    await setMany(Object.fromEntries(placements().filter((x) => isLightLike(x) && devices[x.id]?.on).map((x) => [x.id, { on: false }])));
  } else {
    const sc = sceneById(a.startsWith('scene:') ? a.slice(6) : a);
    if (sc) await applyScene(sc);
  }
}
/** Närvarosimulering när huset är larmat: tänd och släck i kök, sovrum och entré från solnedgången till 23:30. */
let simNext = 0;
const simLit = new Set<string>();
async function simulering(now: Date) {
  const [sh, sm] = solTid(now, false).split(':').map(Number);
  const m = now.getHours() * 60 + now.getMinutes();
  const pa = shared.simulera && larmLage() === 'full' && m >= sh * 60 + sm && m < 23 * 60 + 30;
  if (!pa) {
    if (simLit.size) { await setMany(Object.fromEntries([...simLit].map((id) => [id, { on: false }]))); simLit.clear(); }
    return;
  }
  if (Date.now() < simNext) return;
  simNext = Date.now() + (10 + Math.random() * 25) * 60000;
  const kand = placements().filter((x) => ['kok', 'sov', 'entre'].includes(x.room) && isLightLike(x) && real(x.id));
  if (!kand.length) return;
  const p = kand[Math.floor(Math.random() * kand.length)];
  const tand = !devices[p.id]?.on;
  await set(p.id, tand ? { on: true, value: 40 + Math.round(Math.random() * 40) } : { on: false });
  if (tand) simLit.add(p.id); else simLit.delete(p.id);
}

/* ---------- hemma/borta och proaktiva varningar (samma regler som appen) ---------- */

let husForra: HusLage | null = null;
let ute: { t: number; at: number } | null = null;
/** Utetemperaturen för hemmets ort (Open-Meteo), hämtas högst var 30:e minut. */
async function utetemp() {
  const p = shared.place ?? { lat: 59.33, lon: 18.07 };
  if (ute && Date.now() - ute.at < 30 * 60000) return ute.t;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&current=temperature_2m`);
    const j = await r.json() as { current?: { temperature_2m?: number } };
    if (typeof j.current?.temperature_2m === 'number') ute = { t: j.current.temperature_2m, at: Date.now() };
  } catch { /* behåll senaste */ }
  return ute?.t ?? null;
}
async function narvaroOchVarningar() {
  const lage = husLage(narvaro);
  if (lage !== 'okant' && lage !== husForra) {
    const forra = husForra;
    husForra = lage;
    if (forra !== null && forra !== 'okant' && shared.autoNarvaro !== false) {
      if (lage === 'borta') {
        const sc = sceneById('borta'); if (sc) await applyScene(sc);
        await trigger('leave');
        hand('agir', 'Alla har gått', 'Agir Hub släckte, låste och larmade.');
      } else {
        const vem = narvaro.filter((r) => r.hemma).map((r) => r.namn).join(' och ') || 'Någon';
        // Larmet stängs bara av när någon som får stänga av det kommer hem – inte när en gäst gör det.
        const kanLarma = narvaro.some((r) => r.hemma && r.kanLarma === true);
        const sc = sceneById('hemma');
        if (sc) await applyScene(kanLarma ? sc : { ...sc, alarm: undefined });
        await trigger('home');
        hand('agir', `${vem} kom hem`, kanLarma ? 'Agir Hub avlarmade och tände.' : 'Agir Hub tände. Larmet är kvar på – ingen som får stänga av det kom hem.');
      }
    }
  }
  const P = placements().filter((p) => real(p.id));
  for (const v of varningar({ placements: P, devices, ute: await utetemp(), hus: lage, nu: Date.now() })) {
    if (Date.now() - (lastRun.get(`varning|${v.key}`) ?? 0) < 6 * 3600000) continue;
    lastRun.set(`varning|${v.key}`, Date.now());
    hand(v.kind === 'larm' || v.kind === 'las' ? 'sak' : 'agir', v.title, v.body);
    if (v.kind !== 'agir') void push(v.kind, v.title, v.body, v.url);
  }
}

/* ---------- varje halvminut ---------- */

// Golvvärme som hubben sänkt för dyr el sparas på disk, så att den återställs även efter en omstart.
const ECO_FIL = existsSync('/data') ? '/data/agir-eco.json' : './agir-hub-eco.json';
const eco = new Map<string, number>((() => { try { return Object.entries(JSON.parse(readFileSync(ECO_FIL, 'utf8'))) as [string, number][]; } catch { return []; } })());
const sparaEco = () => { try { writeFileSync(ECO_FIL, JSON.stringify(Object.fromEntries(eco))); } catch { /* skrivskyddat */ } };
// null = vet inte än (precis startad): starta inte "Billig el" bara för att hubben startade mitt i en billig period.
let wasCheap: boolean | null = null;
let tickar = false;
async function tick() {
  if (tickar) return; // Förra varvet pågår fortfarande (långsamt nät): hoppa över det här.
  tickar = true;
  try { await varv(); } finally { tickar = false; }
}
async function varv() {
  const now = new Date(), t = hm(now);
  try { await hamta(); } catch (e) { log(String(e)); }
  if (!jagKor()) return; // En telefon har tagit över ("Kör här i stället").
  // Gamla körmarkeringar (från tidigare dygn) rensas.
  for (const k of lastRun.keys()) if (k.includes(':') && !k.includes(now.toDateString()) && !k.includes(new Date(Date.now() - 86400000).toDateString())) lastRun.delete(k);
  // Scheman, med mjuk uppvakning. Slutar ett schema efter midnatt hör släckningen till gårdagens dag.
  const idag = now.getDay(), igar = (idag + 6) % 7;
  for (const sc of shared.schedules ?? []) {
    if (!sc.on) continue;
    const start = resolveAt(sc.start, now), stop = sc.stop ? resolveAt(sc.stop, now) : null;
    const stopDag = stop && start && stop < start ? igar : idag;
    if (stop === t && sc.days.includes(stopDag) && !lastRun.has(`${sc.id}:${now.toDateString()}e`)) { lastRun.set(`${sc.id}:${now.toDateString()}e`, 1); await Promise.all(sc.targets.map((id) => set(id, { on: false }))); }
    if (!sc.days.includes(idag)) continue;
    if (sc.fade && start) {
      const [h, m] = start.split(':').map(Number);
      const target = new Date(now); target.setHours(h, m, 0, 0);
      const left = (target.getTime() - now.getTime()) / 60000;
      if (left > 0 && left <= sc.fade) {
        const f = 1 - left / sc.fade;
        await Promise.all(sc.targets.map((id) => set(id, { on: true, value: Math.max(1, Math.round(sc.value * f * f)) })));
      }
    }
    const key = `${sc.id}:${now.toDateString()}`;
    if (start === t && !lastRun.has(key + 's')) { lastRun.set(key + 's', 1); hand('agir', `Schema: ${sc.name}`, 'Tändes av Agir Hub.'); await Promise.all(sc.targets.map((id) => set(id, { on: true, ...(isLightLike(placement(id) ?? { kind: 'relay' }) ? { value: sc.value } : {}) }))); }
  }
  // Tid och solnedgång.
  for (const a of shared.automations ?? []) {
    const r = rule(a);
    if (!a.on || !r) continue;
    if (a.days && !a.days.includes(now.getDay())) continue;
    if (r.when === `time:${t}` || (r.when === 'sun' && solTid(now, false) === t)) await trigger(r.when);
  }
  // Elpriset: smart laddning och Eko-värme.
  const hours = await dygnspris(now).catch(() => null);
  if (hours) {
    const imorgon = now.getHours() >= 13 ? await dygnspris(new Date(now.getTime() + 86400000)).catch(() => null) : null;
    const h = now.getHours(), cheap = billigNu(hours, imorgon, h);
    if (cheap && wasCheap === false) await trigger('cheap');
    wasCheap = cheap;
    const sorted = [...hours].filter((x) => !Number.isNaN(x)).sort((x, y) => x - y);
    const dyr = hours[h] >= sorted[Math.floor(sorted.length * 0.75)] && hours[h] > 1;
    for (const p of placements()) {
      const d = devices[p.id];
      if (!d || !real(p.id)) continue;
      if (p.kind === 'charger' && d.on) {
        // Laddläget (Smart/Nu/Paus) väljs i appen och finns i hushållets inställningar.
        const lage = (shared.local?.[p.id]?.mode as string | undefined) ?? d.mode;
        const want = lage === 'now' || (lage !== 'pause' && cheap);
        if (!!d.charging !== want) { hand('energi', want ? 'Laddningen startade' : 'Laddningen pausades', want ? 'Elen är som billigast nu.' : 'Väntar på billigare el.'); await set(p.id, { charging: want }); }
      }
      if (p.kind === 'heat') {
        // Har någon ändrat temperaturen eller läget sedan hubben sänkte den gäller det nya.
        if (eco.has(p.id) && (d.mode !== 'eco' || Math.abs(d.value - (eco.get(p.id)! - 1)) > 0.01)) { eco.delete(p.id); sparaEco(); continue; }
        if (d.mode !== 'eco') continue;
        if (dyr && !eco.has(p.id)) { eco.set(p.id, d.value); sparaEco(); await set(p.id, { value: d.value - 1 }); hand('energi', 'Golvvärmen sänktes 1°', `${p.name} · elen är dyr just nu.`); }
        else if (!dyr && eco.has(p.id)) { await set(p.id, { value: eco.get(p.id)! }); eco.delete(p.id); sparaEco(); hand('energi', 'Golvvärmen tillbaka', `${p.name} · elen är billigare igen.`); }
      }
    }
  }
  await simulering(now);
  await narvaroOchVarningar();
  await dorrkoder();
  // Söndag kl 18: veckan som gick, som notis till hushållet (molnet ser till att det bara blir en).
  // Veckosammanfattningen hamnar i Händelser men blir ingen notis (bara viktigt skickas).
  if (now.getDay() === 0 && t === '18:00') void cloud('POST', { action: 'vecka', tyst: true }).catch(() => {});
  // Dörren har stått olåst i tio minuter.
  const lock = placements().find((p) => p.kind === 'lock' && real(p.id));
  const open = !!lock && devices[lock.id] && !devices[lock.id].on;
  if (!open) { unlockedSince = null; unlockedSent = false; }
  else { unlockedSince ??= Date.now(); if (!unlockedSent && Date.now() - unlockedSince > 10 * 60000) { unlockedSent = true; void push('las', 'Ytterdörren är olåst', 'Den har stått olåst i 10 minuter.', '/sakerhet'); } }
}

/* ---------- dörrkoder (Z-Wave-lås via Home Assistant) ---------- */

async function haTjanst(domain: string, service: string, data: Record<string, unknown>) {
  const r = await fetch(`${HA_URL}/api/services/${domain}/${service}`, { method: 'POST', headers: { Authorization: `Bearer ${HA_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  if (!r.ok) throw new Error(`${domain}.${service} svarade ${r.status}: ${(await r.text()).slice(0, 120)}`);
}
/** Lägger in nya koder i låset och tar bort dem som gått ut. */
async function dorrkoder() {
  const lock = placements().find((p) => p.kind === 'lock' && real(p.id));
  if (!lock || !koder.length) return;
  const entity_id = MAP[lock.id];
  for (const k of koder) {
    const ute = !!k.valid_until && Date.parse(k.valid_until) <= Date.now();
    try {
      if (ute && k.status !== 'borttagen') {
        if (k.status === 'aktiv') await haTjanst('zwave_js', 'clear_lock_usercode', { entity_id, code_slot: k.slot });
        await cloud('POST', { action: 'code_status', id: k.id, status: 'borttagen', info: '' });
        hand('sak', 'Dörrkod borttagen', `${k.label} · tiden har gått ut.`);
      } else if (!ute && k.status === 'vantar') {
        await haTjanst('zwave_js', 'set_lock_usercode', { entity_id, code_slot: k.slot, usercode: k.code });
        await cloud('POST', { action: 'code_status', id: k.id, status: 'aktiv', info: '' });
        hand('sak', 'Dörrkod aktiv', `${k.label} kan låsa upp ytterdörren${k.valid_until ? ` till och med ${new Date(k.valid_until).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })}` : ''}.`);
      }
    } catch (e) {
      if (k.status === 'vantar') await cloud('POST', { action: 'code_status', id: k.id, status: 'fel', info: 'Låset tog inte emot koden. Agir stöder koder på Z-Wave-lås.' }).catch(() => {});
      log('Dörrkod', k.label, String(e));
    }
  }
}

/* ---------- start ---------- */

async function main() {
  await hamta();
  if (!Object.keys(MAP).length) MAP = shared.haMap ?? {};
  if (!Object.keys(MAP).length) { console.error('Inga enheter kopplade. Koppla Home Assistant under Anslut i appen först.'); process.exit(1); }
  ha = new HomeAssistantAdapter(HA_URL, HA_TOKEN, MAP, (id) => placement(id)?.kind);
  lyssna();
  const snap = await ha.connect();
  devices = snap.devices; alarm = snap.alarm;
  log(`Agir Hub för ${householdName} · ${Object.keys(devices).length} enheter från Home Assistant`);
  await cloud('POST', { action: 'claim', name: NAME });
  hand('agir', `${NAME} startade`, `Kör hemmet dygnet runt · ${Object.keys(devices).length} enheter från Home Assistant · version ${HUB_VERSION}.`);
  setInterval(() => void tick().catch((e) => log('Fel', String(e))), 30000);
  // Alla riktiga enheters läge till telefonerna direkt, sedan kommandon från dem löpande.
  for (const id of Object.keys(devices)) rapportera(id);
  let hamtar = false;
  setInterval(() => { if (hamtar) return; hamtar = true; void kommandon().finally(() => { hamtar = false; }); }, 2000);
  // Säg till molnet att hubben lever, så att telefonerna låter den köra.
  setInterval(() => void cloud('POST', { action: 'heartbeat', name: NAME }).catch(() => {}), 5 * 60000);
  void tick();
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { void cloud('POST', { action: 'release' }).finally(() => process.exit(0)); });
}
void main().catch((e) => { console.error(e); process.exit(1); });
