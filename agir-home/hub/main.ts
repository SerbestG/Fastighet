/**
 * Agir Hub – körs i huset (t.ex. på samma dator som Home Assistant) och sköter hemmet dygnet runt,
 * även när ingen telefon har appen öppen:
 *   scheman och väckning, automationer (tid, solnedgång, billig el, läcka, dörr), smart laddning,
 *   Eko-värme efter elpriset, autolåsning, larm vid rörelse, läcka och olåst dörr (push till hushållet).
 *
 * Starta:  AGIR_HUB_TOKEN=… HA_URL=http://homeassistant.local:8123 HA_TOKEN=… AGIR_MAP='{"l1":"light.tak"}' node agir-hub.mjs
 * Hubbnyckeln och kartan visas under Konto → Agir Hub i appen.
 */
import { HomeAssistantAdapter } from '../src/devices/homeAssistantAdapter';
import type { AlarmMode, DeviceState, DeviceStates } from '../src/devices/types';
import { isLightLike, PLACEMENTS, roomById, type Placement } from '../src/home/model';
import { HOME_SCENES, LIGHT_SCENES, type Scene } from '../src/home/scenes';

import { existsSync, readFileSync } from 'node:fs';

// Som Home Assistant-tillägg kommer inställningarna från /data/options.json och Home Assistant nås via Supervisor.
const OPT: { hub_token?: string; map?: string; name?: string } = existsSync('/data/options.json') ? JSON.parse(readFileSync('/data/options.json', 'utf8')) : {};
const SUP = process.env.SUPERVISOR_TOKEN;
const CLOUD = process.env.AGIR_CLOUD ?? 'https://owbfmtzlcbezfhpheyje.supabase.co/functions/v1';
const TOKEN = OPT.hub_token || process.env.AGIR_HUB_TOKEN || '';
const HA_URL = (process.env.HA_URL || (SUP ? 'http://supervisor/core' : '')).replace(/\/$/, '');
const HA_TOKEN = process.env.HA_TOKEN || SUP || '';
const NAME = OPT.name || process.env.AGIR_HUB_NAME || 'Agir Hub';
let MAP: Record<string, string> = {};
try { MAP = JSON.parse(OPT.map || process.env.AGIR_MAP || '{}'); } catch { /* tom karta */ }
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

interface Automation { id: string; name: string; on: boolean; when?: string; dos?: string[] }
interface Schedule { id: string; name: string; on: boolean; targets: string[]; value: number; start: string; stop?: string; days: number[]; fade?: number }
interface Shared {
  alarm?: AlarmMode; automations?: Automation[]; schedules?: Schedule[]; customScenes?: Scene[]; extra?: Placement[];
  place?: { lat: number; lon: number } | null; region?: string; comfort?: number; runner?: string | null;
  /** Agir-enhet → Home Assistant-entitet, delad från telefonen som kopplade Home Assistant. */
  haMap?: Record<string, string>;
}
let shared: Shared = {};
interface Kod { id: string; label: string; code: string; slot: number; valid_until: string | null; status: string }
let koder: Kod[] = [];
let householdName = '';

async function cloud(method: 'GET' | 'POST', body?: unknown) {
  const r = await fetch(`${CLOUD}/agir-hub`, { method, headers: { 'x-agir-hub': TOKEN, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`Agir-molnet svarade ${r.status}: ${await r.text()}`);
  return r.json();
}
async function hamta() {
  const j = await cloud('GET') as { name: string; data: Shared; codes?: Kod[] };
  shared = j.data ?? {};
  koder = j.codes ?? [];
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

async function set(id: string, patch: Partial<DeviceState>) {
  if (!real(id)) return;
  try { await ha.setDevice(id, patch); devices[id] = { ...devices[id], ...patch }; } catch (e) { log('Kunde inte styra', id, String(e)); }
}
const setMany = (patches: Record<string, Partial<DeviceState>>) => Promise.all(Object.entries(patches).map(([id, p]) => set(id, p)));
const sceneById = (id: string) => [...(shared.customScenes ?? []), ...HOME_SCENES, ...LIGHT_SCENES].find((s) => s.id === id);
async function applyScene(sc: Scene) {
  const others = sc.offOthers ? Object.fromEntries(placements().filter((p) => isLightLike(p) && !(p.id in sc.patches)).map((p) => [p.id, { on: false }])) : {};
  await setMany({ ...others, ...sc.patches });
  if (sc.alarm && sc.alarm !== alarm) { try { await ha.setAlarm(sc.alarm); alarm = sc.alarm; } catch { /* larm saknas */ } }
  hand('agir', `Scenen ${sc.label} startade`, 'Av Agir Hub.');
}

/* ---------- elpris och sol ---------- */

let prices: { day: string; hours: number[] } | null = null;
async function priser() {
  const d = new Date();
  const key = d.toDateString();
  if (prices?.day === key) return prices.hours;
  const ymd = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const r = await fetch(`https://www.elprisetjustnu.se/api/v1/prices/${ymd}_${shared.region ?? 'SE3'}.json`);
  if (!r.ok) return null;
  const rows = await r.json() as { SEK_per_kWh: number; time_start: string }[];
  const sum = Array(24).fill(0), n = Array(24).fill(0);
  for (const x of rows) { const h = new Date(x.time_start).getHours(); sum[h] += x.SEK_per_kWh; n[h]++; }
  prices = { day: key, hours: sum.map((v, h) => (n[h] ? v / n[h] : NaN)) };
  return prices.hours;
}
/** Billigaste tre sammanhängande timmarna som återstår idag. */
function billigNu(hours: number[], h0: number) {
  let best = h0, bestAvg = Infinity;
  for (let i = h0; i + 3 <= 24; i++) { const a = (hours[i] + hours[i + 1] + hours[i + 2]) / 3; if (a < bestAvg) { bestAvg = a; best = i; } }
  return h0 >= best && h0 < best + 3;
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
const lyssna = () => ha.subscribe((e) => {
  if (e.type === 'alarm') { alarm = e.mode; return; }
  if (e.type !== 'device') return;
  const before = devices[e.id];
  devices[e.id] = { ...before, ...e.state };
  const p = placement(e.id);
  if (!p) return;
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
  if (p.kind === 'motion' && e.state.lastMotion && e.state.lastMotion !== before?.lastMotion && alarm === 'full') larma('Rörelse');
  if (p.kind === 'window' && before && before.on && !e.state.on && alarm !== 'off') larma(`${p.name} öppnades`);
  if (p.kind === 'lock' && before?.on && !e.state.on) {
    void trigger('door');
    clearTimeout(autoLock);
    autoLock = setTimeout(() => { if (!devices[e.id]?.on) { hand('sak', 'Ytterdörren låstes', 'Agir Hub låste två minuter efter att den låstes upp.'); void set(e.id, { on: true }); } }, 120000);
  }
});

/* ---------- varje halvminut ---------- */

const eco = new Map<string, number>();
let wasCheap = false;
async function tick() {
  const now = new Date(), t = hm(now);
  try { await hamta(); } catch (e) { log(String(e)); }
  if (shared.runner && shared.runner !== 'hub') return; // En telefon har tagit över ("Kör här i stället").
  // Scheman, med mjuk uppvakning.
  for (const sc of shared.schedules ?? []) {
    if (!sc.on || !sc.days.includes(now.getDay())) continue;
    const start = resolveAt(sc.start, now), stop = sc.stop ? resolveAt(sc.stop, now) : null;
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
    if (stop === t && !lastRun.has(key + 'e')) { lastRun.set(key + 'e', 1); await Promise.all(sc.targets.map((id) => set(id, { on: false }))); }
  }
  // Tid och solnedgång.
  for (const a of shared.automations ?? []) {
    const r = rule(a);
    if (!a.on || !r) continue;
    if (r.when === `time:${t}` || (r.when === 'sun' && solTid(now, false) === t)) await trigger(r.when);
  }
  // Elpriset: smart laddning och Eko-värme.
  const hours = await priser().catch(() => null);
  if (hours) {
    const h = now.getHours(), cheap = billigNu(hours, h);
    if (cheap && !wasCheap) await trigger('cheap');
    wasCheap = cheap;
    const sorted = [...hours].filter((x) => !Number.isNaN(x)).sort((x, y) => x - y);
    const dyr = hours[h] >= sorted[Math.floor(sorted.length * 0.75)] && hours[h] > 1;
    for (const p of placements()) {
      const d = devices[p.id];
      if (!d || !real(p.id)) continue;
      if (p.kind === 'charger' && d.on) {
        const want = d.mode === 'now' || (d.mode !== 'pause' && cheap);
        if (!!d.charging !== want) { hand('energi', want ? 'Laddningen startade' : 'Laddningen pausades', want ? 'Elen är som billigast nu.' : 'Väntar på billigare el.'); await set(p.id, { charging: want }); }
      }
      if (p.kind === 'heat' && d.mode === 'eco') {
        if (dyr && !eco.has(p.id)) { eco.set(p.id, d.value); await set(p.id, { value: d.value - 1 }); hand('energi', 'Golvvärmen sänktes 1°', `${p.name} · elen är dyr just nu.`); }
        else if (!dyr && eco.has(p.id)) { await set(p.id, { value: eco.get(p.id)! }); eco.delete(p.id); hand('energi', 'Golvvärmen tillbaka', `${p.name} · elen är billigare igen.`); }
      }
    }
  }
  await dorrkoder();
  // Söndag kl 18: veckan som gick, som notis till hushållet (molnet ser till att det bara blir en).
  if (now.getDay() === 0 && t === '18:00') void cloud('POST', { action: 'vecka' }).catch(() => {});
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
  hand('agir', `${NAME} startade`, `Kör hemmet dygnet runt · ${Object.keys(devices).length} enheter från Home Assistant.`);
  setInterval(() => void tick().catch((e) => log('Fel', String(e))), 30000);
  // Säg till molnet att hubben lever, så att telefonerna låter den köra.
  setInterval(() => void cloud('POST', { action: 'heartbeat', name: NAME }).catch(() => {}), 5 * 60000);
  void tick();
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { void cloud('POST', { action: 'release' }).finally(() => process.exit(0)); });
}
void main().catch((e) => { console.error(e); process.exit(1); });
