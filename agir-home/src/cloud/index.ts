/**
 * Agir Home i molnet: konton, hushåll som delas, synk av inställningar och foton, och push.
 * Appen fungerar som vanligt utan konto – molnet är ett tillägg.
 */
import { createClient, type RealtimeChannel, type User } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';
import { startEnheter, stopEnheter } from './enheter';
import { raknaLokalaVanor, startNarvaro, stopNarvaro } from './narvaro';
import { loadHAConfig } from '../devices';
import { valjKorare, setMe, setKameraAktiv, getState, patchApp, setAlertForwarder, setSharedHome, subscribeApp, syncAlarmToDevices, type AppState } from '../state/store';

// No built-in fallback: the build must say which Supabase project it talks to (vite.config.ts checks it, and refuses
// the production project unless the build is an approved production build). A build without it does not start.
const URL_ = String(import.meta.env.VITE_SUPABASE_URL ?? '');
const KEY = String(import.meta.env.VITE_SUPABASE_KEY ?? '');
if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(URL_) || !/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(KEY)) {
  throw new Error('Agir Home: VITE_SUPABASE_URL / VITE_SUPABASE_KEY saknas eller är fel. Ingen standardadress används.');
}
export const sb = createClient(URL_, KEY, { auth: { persistSession: true, storageKey: 'agir.konto.v1' } });
export const PUSH_URL = `${URL_}/functions/v1/agir-push`;
export const TURN_URL = `${URL_}/functions/v1/agir-turn`;
export const PUBLIC_KEY = KEY;

/* ---------- inbjudningslänk ---------- */

const INBJUDAN = 'agir.inbjudan';
// Öppnades appen från en inbjudningslänk (…?kod=ABC123) sparas koden tills personen loggat in och gått med.
try { const k = new URLSearchParams(location.search).get('kod'); if (k && /^[0-9A-F]{6}$/i.test(k)) localStorage.setItem(INBJUDAN, k.toUpperCase()); } catch { /* ingen lagring */ }
export const sparadInbjudan = () => { try { return localStorage.getItem(INBJUDAN); } catch { return null; } };
const glomInbjudan = () => { try { localStorage.removeItem(INBJUDAN); } catch { /* ingen lagring */ } };
/** Länken som delas: öppnar Konto med koden ifylld. */
export function inbjudningslank(code: string) {
  return import.meta.env.VITE_ROUTER === 'hash' ? `${location.origin}${location.pathname}?kod=${code}#konto` : `${location.origin}/konto?kod=${code}`;
}
/** Delar länken med telefonens delameny, eller kopierar den. */
export async function delaInbjudan(hem: string, code: string) {
  const url = inbjudningslank(code);
  const text = `Gå med i ${hem} i Agir Home. Öppna länken, logga in och tryck Gå med. Koden är ${code}.`;
  if (navigator.share) { try { await navigator.share({ title: 'Agir Home', text, url }); return 'delad'; } catch { return 'avbruten'; } }
  await navigator.clipboard.writeText(`${text} ${url}`);
  return 'kopierad';
}

export interface Household { id: string; name: string; invite_code: string; role: string }
export type Perms = Partial<Record<'ljus' | 'varme' | 'las' | 'larm' | 'kamera' | 'ladd', boolean>>;
export interface Member { user_id: string; role: string; display_name: string; perms: Perms; expires_at: string | null }
export interface CloudState {
  status: 'start' | 'utloggad' | 'inloggad' | 'fel';
  user: User | null;
  household: Household | null;
  members: Member[];
  hubToken: string | null;
  synced: number | null;
  push: 'av' | 'pa' | 'saknas';
  error: string | null;
  /** Det Agir Hub gjort i huset (de senaste 30 dagarna), för Händelser. */
  logg: HubbHandelse[];
  /** Koder till ytterdörren: ägaren ser alla, en medlem bara sin egen. */
  koder: Dorrkod[];
}
export interface Dorrkod { id: string; user_id: string | null; label: string; code: string; slot: number; valid_until: string | null; status: 'vantar' | 'aktiv' | 'fel' | 'borttagen'; status_info: string }
export interface HubbHandelse { id: number; at: string; cat: 'sak' | 'klim' | 'energi' | 'agir'; title: string; sub: string; source: string }

let cs: CloudState = { status: 'start', user: null, household: null, members: [], hubToken: null, synced: null, push: 'av', error: null, logg: [], koder: [] };
const subs = new Set<() => void>();
const setC = (p: Partial<CloudState>) => { cs = { ...cs, ...p }; subs.forEach((f) => f()); };
export const getCloud = () => cs;
export function useCloud() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => cs);
}

/** Det som delas i hushållet, även larmläget (så att kameratelefoner vet när huset är larmat). Tema, namn och händelser är personliga. */
const SHARED: (keyof AppState)[] = ['alarm', 'customScenes', 'schedules', 'buttons', 'automations', 'place', 'region', 'comfort', 'extra', 'local', 'simulera', 'runner', 'runnerName', 'runnerRiktig', 'runnerSeen', 'hubSeen', 'haMap', 'ecoSank', 'hem', 'autoNarvaro', 'husLage'];
export const CLIENT = Math.random().toString(36).slice(2);
// Körningstider (lastRun, lastStart …) ändras av sig själva och räknas inte som ändringar.
const VOLATILE = new Set(['lastRun', 'lastStart', 'lastStop', 'hubSeen']);
const sharedJson = (s: AppState) => JSON.stringify(SHARED.map((k) => s[k]), (k, v) => (VOLATILE.has(k) ? undefined : v));
/** Det telefonen själv kan ha ändrat. Larmläget kommer från enheterna vid start och räknas inte som en egen ändring. */
const ownJson = (s: AppState) => JSON.stringify(SHARED.filter((k) => !['alarm', 'hubSeen', 'runner', 'runnerName', 'runnerRiktig', 'runnerSeen', 'ecoSank', 'haMap', 'husLage'].includes(k)).map((k) => s[k]), (k, v) => (VOLATILE.has(k) ? undefined : v));
let lastOwn = '';
type Kord = { id: string; lastRun?: number; lastStart?: number; lastStop?: number };
/** Behåller den senaste körtiden per automation/schema, så att en annan telefons gamla kopia inte får något att köras igen. */
function behallKortider<T extends Kord>(lokal: T[], fjarr: T[]): T[] {
  const m = new Map(lokal.map((x) => [x.id, x]));
  return fjarr.map((r) => {
    const l = m.get(r.id);
    if (!l) return r;
    const max = (a?: number, b?: number) => (a || b ? Math.max(a ?? 0, b ?? 0) : undefined);
    return { ...r, lastRun: max(l.lastRun, r.lastRun), lastStart: max(l.lastStart, r.lastStart), lastStop: max(l.lastStop, r.lastStop) };
  });
}

const swe = (m: string) =>
  /Invalid login/i.test(m) ? 'Fel e-post eller lösenord.'
    : /already registered/i.test(m) ? 'Det finns redan ett konto med den e-posten. Logga in i stället.'
      : /Email not confirmed/i.test(m) ? 'Bekräfta e-posten först – titta i inkorgen.'
        : /Password should be/i.test(m) ? 'Lösenordet måste vara minst 6 tecken.'
          : /rate limit/i.test(m) ? 'För många försök. Vänta en stund.'
            : /Fel kod/.test(m) ? 'Koden stämmer inte. Kontrollera de sex tecknen.'
              : /Failed to fetch|NetworkError/i.test(m) ? 'Ingen kontakt med Agir-molnet just nu.'
                : m;

/* ---------- konto ---------- */

export async function signUp(email: string, password: string) {
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
  if (error) throw new Error(swe(error.message));
  return { needsConfirm: !data.session };
}
export async function signIn(email: string, password: string) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(swe(error.message));
}
export async function resetPassword(email: string) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) throw new Error(swe(error.message));
}
export async function signOut() {
  await disablePush().catch(() => {});
  await sb.auth.signOut();
}

/* ---------- hushåll ---------- */

export async function createHousehold(name: string) {
  const { error } = await sb.rpc('create_household', { p_name: name, p_display_name: getState().ownerName });
  if (error) throw new Error(swe(error.message));
  await loadHousehold(true);
}
export async function joinHousehold(code: string) {
  const { data, error } = await sb.rpc('join_household', { p_code: code, p_display_name: getState().ownerName });
  if (error) throw new Error(swe(error.message));
  // Fel kod: servern svarar tomt (så att försöket räknas – för många fel spärrar en stund).
  if (!data) throw new Error('Koden stämmer inte. Kontrollera de sex tecknen.');
  dirty = false; // den som går med tar hushållets inställningar
  glomInbjudan();
  // Hemmet är redan inställt av hushållet: hoppa över välkomstguiden, så att den inte skriver över deras inställningar.
  patchApp({ onboarded: true });
  await loadHousehold(false);
}
export async function newInviteCode() {
  if (!cs.household) return;
  const { data, error } = await sb.rpc('new_invite_code', { hh: cs.household.id });
  if (error) throw new Error(swe(error.message));
  setC({ household: { ...cs.household, invite_code: data as string } });
}
export async function leaveHousehold() {
  if (!cs.household || !cs.user) return;
  await disablePush().catch(() => {});
  await sb.from('household_members').delete().eq('household_id', cs.household.id).eq('user_id', cs.user.id);
  stopSync();
  setMe(null);
  setC({ household: null, members: [], hubToken: null, synced: null });
}
/* ---------- dörrkoder ---------- */

async function loadKoder() {
  if (!cs.household) return;
  const { data } = await sb.from('door_codes').select('id, user_id, label, code, slot, valid_until, status, status_info').eq('household_id', cs.household.id).neq('status', 'borttagen').order('created_at');
  setC({ koder: (data ?? []) as Dorrkod[] });
}
/** Ägaren skapar en kod till ytterdörren. Agir Hub lägger in den i låset. */
export async function skapaDorrkod(label: string, userId: string | null, validUntil: string | null) {
  if (!cs.household) return null;
  const upptagna = new Set(cs.koder.map((k) => k.slot));
  let slot = 10; while (upptagna.has(slot)) slot++;
  // Sex siffror, inte samma siffra överallt och inte en enkel stege.
  let code = '';
  do { code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)); } while (/^(\d)\1+$/.test(code) || '0123456789'.includes(code) || '9876543210'.includes(code));
  const { data, error } = await sb.from('door_codes').insert({ household_id: cs.household.id, user_id: userId, label: label.slice(0, 40), code, slot, valid_until: validUntil }).select().single();
  if (error) throw new Error(swe(error.message));
  await loadKoder();
  return data as Dorrkod;
}
/** Tar bort en kod: den slutar gälla nu och hubben tar bort den ur låset. */
export async function tabortDorrkod(id: string) {
  const { error } = await sb.from('door_codes').update({ valid_until: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(swe(error.message));
  await loadKoder();
}

/* ---------- veckosammanfattning utan hubb ---------- */

// Utan Agir Hub skickar ägarens telefon veckans sammanfattning på söndag kväll (molnet ser till att det bara blir en).
setInterval(() => {
  const d = new Date();
  if (d.getDay() !== 0 || d.getHours() < 18 || !cs.household || !cs.hubToken) return;
  const s = getState();
  if (s.runner === 'hub' && Date.now() - s.hubSeen < 15 * 60000) return;
  const vecka = `agir.vecka.${d.toDateString()}`;
  try { if (localStorage.getItem(vecka)) return; localStorage.setItem(vecka, '1'); } catch { return; }
  void fetch(`${URL_}/functions/v1/agir-hub`, { method: 'POST', headers: { 'x-agir-hub': cs.hubToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'vecka', tyst: true }) }).catch(() => {});
}, 60000);

/** Ägaren ändrar en medlems roll och behörigheter (kontrolleras i databasen). */
export async function setMember(userId: string, role: string, perms: Perms, expires: string | null = null) {
  if (!cs.household) return;
  const { error } = await sb.rpc('set_member', { hh: cs.household.id, p_user: userId, p_role: role, p_perms: perms, p_expires: expires });
  if (error) throw new Error(swe(error.message));
  // Förlängs eller kortas tillgången följer dörrkoden med.
  const fore = cs.members.find((m) => m.user_id === userId)?.expires_at ?? null;
  if (fore !== expires) await sb.from('door_codes').update({ valid_until: expires }).eq('household_id', cs.household.id).eq('user_id', userId).neq('status', 'borttagen');
  await loadMembers();
}

export async function setDisplayName(name: string) {
  if (!cs.household || !cs.user) return;
  await sb.from('household_members').update({ display_name: name.slice(0, 40) }).eq('household_id', cs.household.id).eq('user_id', cs.user.id);
  await loadMembers();
}

async function loadMembers() {
  if (!cs.household) return;
  const { data } = await sb.from('household_members').select('user_id, role, display_name, perms, expires_at').eq('household_id', cs.household.id).order('joined_at');
  const members = (data ?? []) as Member[];
  const mig = members.find((m) => m.user_id === cs.user?.id);
  // Rollen och behörigheterna styr vad den här telefonen får göra. Ändras de av ägaren slår det igenom direkt.
  setMe(mig ? { role: mig.role, perms: mig.perms ?? {} } : null);
  if (mig && cs.household && cs.household.role !== mig.role) setC({ household: { ...cs.household, role: mig.role } });
  setC({ members });
}

/** Hämtar användarens hushåll. seed = den här telefonen skapade hushållet och lägger upp sina inställningar. */
async function loadHousehold(seed = false) {
  if (!cs.user) return;
  const { data: m, error } = await sb.from('household_members').select('role, expires_at, households(id, name, invite_code)').eq('user_id', cs.user.id).limit(1).maybeSingle();
  if (error) { setC({ error: swe(error.message) }); return; }
  const h = (m as unknown as { role: string; expires_at: string | null; households: { id: string; name: string; invite_code: string } | null } | null);
  if (!h?.households) {
    stopSync(); setMe(null);
    // Gästtillgången har gått ut: säg det i stället för att låtsas att man aldrig varit med.
    const utgick = h?.expires_at ? new Date(h.expires_at).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long' }) : null;
    setC({ household: null, members: [], hubToken: null, error: utgick ? `Din gästtillgång gick ut ${utgick}. Be ägaren förlänga den.` : null });
    return;
  }
  setC({ household: { ...h.households, role: h.role }, error: null });
  // Kamerabevakningen är ett abonnemang; molnet spärrar klippen när det är avslutat, appen stänger av kamerorna.
  const { data: kam } = await sb.rpc('kamera_aktiv', { hh: h.households.id });
  if (typeof kam === 'boolean') setKameraAktiv(kam);
  await loadMembers();
  if (h.role === 'agare') {
    const { data: t } = await sb.from('household_hub_tokens').select('token').eq('household_id', h.households.id).maybeSingle();
    setC({ hubToken: t?.token ?? null });
  } else setC({ hubToken: null });
  await startSync(seed);
  setC({ push: await pushStatus() });
}

/* ---------- synk ---------- */

let channel: RealtimeChannel | null = null;
let dirty = false;
/** När den osynkade ändringen gjordes (ms). Används för att avgöra vem som vinner mot molnet. */
let dirtyAt = 0;
/** Hushållet som telefonens senaste synk gällde. Bara ändringar gjorda efter en synk med SAMMA hushåll får vinna mot molnet. */
const SYNK_HH = 'agir.synk.hh';
function harSynkatMed(hh: string) {
  try {
    const v = localStorage.getItem(SYNK_HH);
    // Äldre installationer (före R1) har synkat men saknar nyckeln: de räknas som samma hushåll en gång.
    return v ? v === hh : !!localStorage.getItem('agir.synk.v1');
  } catch { return false; }
}
let live = false;
let lastShared = '';
let lastPhotos: Record<string, string> = {};
let saveTimer: number | undefined;
let applying = false;

function applyRemote(data: Record<string, unknown>) {
  const patch: Partial<AppState> = {};
  for (const k of SHARED) if (k in data && data[k] !== undefined && data[k] !== null) (patch as Record<string, unknown>)[k] = data[k];
  const cur = getState();
  if (Array.isArray(patch.automations)) patch.automations = behallKortider(cur.automations, patch.automations);
  if (Array.isArray(patch.schedules)) patch.schedules = behallKortider(cur.schedules, patch.schedules);
  const prevAlarm = cur.alarm;
  applying = true;
  patchApp(patch);
  applying = false;
  // Larmet slogs på/av i en annan telefon: ge det riktiga larmet samma läge.
  if (patch.alarm && patch.alarm !== prevAlarm) syncAlarmToDevices(patch.alarm);
  lastShared = sharedJson(getState());
  lastOwn = ownJson(getState());
  try { localStorage.setItem('agir.synk.v1', lastShared); localStorage.setItem('agir.synk.egen', lastOwn); localStorage.setItem('agir.synk.at', String(Date.now())); if (cs.household) localStorage.setItem(SYNK_HH, cs.household.id); } catch { /* fullt */ }
}

function applyPhotos(rows: { room: string; data: string }[], replace: boolean) {
  const photos = replace ? {} as Record<string, string> : { ...getState().photos };
  for (const r of rows) photos[r.room] = r.data;
  try { localStorage.setItem('agir.foto.v1', JSON.stringify(photos)); } catch { /* fullt */ }
  lastPhotos = photos;
  applying = true;
  patchApp({ photos });
  applying = false;
}

async function pushShared() {
  if (!cs.household) return;
  const s = getState();
  const data = Object.fromEntries(SHARED.map((k) => [k, s[k]]));
  const { error } = await sb.from('household_state').upsert({ household_id: cs.household.id, data, updated_at: new Date().toISOString(), updated_by: cs.user?.id, client_id: CLIENT });
  if (!error) { lastShared = sharedJson(s); lastOwn = ownJson(s); try { localStorage.setItem('agir.synk.v1', lastShared); localStorage.setItem('agir.synk.egen', lastOwn); localStorage.setItem('agir.synk.at', String(Date.now())); localStorage.setItem(SYNK_HH, cs.household.id); } catch { /* fullt */ } setC({ synced: Date.now() }); }
}

/** Skickar upp väntande ändringar direkt (t.ex. innan appen startas om). */
export async function flushSync() {
  if (!live || !cs.household) return;
  window.clearTimeout(saveTimer);
  if (sharedJson(getState()) !== lastShared) await pushShared();
}

let fotonPagar = false;
async function pushPhotos() {
  if (!cs.household || fotonPagar) return;
  fotonPagar = true;
  try {
    // Ändras fotona under uppladdningen tas de med i nästa varv, aldrig två gånger samtidigt.
    for (;;) {
      const now = getState().photos, fore = lastPhotos;
      if (now === fore) break;
      lastPhotos = now;
      const hh = cs.household!.id;
      for (const [room, data] of Object.entries(now)) if (fore[room] !== data) await sb.from('room_photos').upsert({ household_id: hh, room, data, updated_at: new Date().toISOString() });
      for (const room of Object.keys(fore)) if (!(room in now)) await sb.from('room_photos').delete().eq('household_id', hh).eq('room', room);
    }
    setC({ synced: Date.now() });
  } finally { fotonPagar = false; }
}

async function startSync(seed: boolean) {
  stopSync();
  const hh = cs.household!.id;
  const { data: st } = await sb.from('household_state').select('data, updated_at').eq('household_id', hh).maybeSingle();
  const remote = (st?.data ?? {}) as Record<string, unknown>;
  const remoteAt = st?.updated_at ? Date.parse(st.updated_at) : 0;
  // Den senaste ändringen vinner: telefonens (gjord medan appen startade eller offline) eller hushållets i molnet.
  // En telefon som aldrig synkat med det här hushållet (ny installation, välkomstguiden gjord före inloggningen, ett annat
  // hushåll) tar ALLTID hushållets inställningar – annars skulle dess standardvärden skriva över hushållets enhetskarta,
  // automationer och plats.
  if (seed || !Object.keys(remote).length || (dirty && dirtyAt > remoteAt && harSynkatMed(hh))) {
    // Telefonens egna ändringar vinner, men larmläget, vem som kör automationerna och kopplingen till Home Assistant tas
    // alltid från hushållet (telefonens egna HA-kopplingar läggs till nedan).
    if (!seed && Object.keys(remote).length) {
      const keep: Partial<AppState> = {};
      for (const k of ['alarm', 'runner', 'runnerName', 'hubSeen', 'haMap'] as const) if (remote[k] !== undefined) (keep as Record<string, unknown>)[k] = remote[k];
      const prevAlarm = getState().alarm;
      applying = true; patchApp(keep); applying = false;
      if (keep.alarm && keep.alarm !== prevAlarm) syncAlarmToDevices(keep.alarm);
    }
    await pushShared();
  } else applyRemote(remote);
  dirty = false;
  live = true;
  // Ändrades något medan vi laddade upp eller ner tas det med nu.
  if (sharedJson(getState()) !== lastShared) await pushShared();
  const { data: ph } = await sb.from('room_photos').select('room, data').eq('household_id', hh);
  if (seed || !(ph ?? []).length) { lastPhotos = {}; await pushPhotos(); } else applyPhotos(ph ?? [], true);
  lastShared = sharedJson(getState());
  setSharedHome(true);
  // Den här telefonen når Home Assistant: se till att hushållet vet vilka enheter som är riktiga (för kommandon och Agir Hub).
  const ha = loadHAConfig();
  if (ha && Object.keys(ha.map).length && JSON.stringify({ ...getState().haMap, ...ha.map }) !== JSON.stringify(getState().haMap)) patchApp({ haMap: { ...getState().haMap, ...ha.map } });
  // Enheternas läge i realtid för hela hushållet.
  await startEnheter(hh).catch((e) => console.warn('Realtid:', e));
  await startNarvaro(hh).catch((e) => console.warn('Närvaro:', e));
  // Ingen telefon kör automationerna än: den här tar det.
  valjKorare();
  setC({ synced: Date.now() });

  await loadKoder();
  const { data: lg } = await sb.from('household_log').select('id, at, cat, title, sub, source').eq('household_id', hh).order('at', { ascending: false }).limit(100);
  setC({ logg: (lg ?? []) as HubbHandelse[] });

  channel = sb.channel(`hem-${hh}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'door_codes', filter: `household_id=eq.${hh}` }, () => void loadKoder())
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'household_log', filter: `household_id=eq.${hh}` }, (p) => {
      setC({ logg: [p.new as HubbHandelse, ...cs.logg].slice(0, 100) });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'household_state', filter: `household_id=eq.${hh}` }, (p) => {
      const row = p.new as { data?: Record<string, unknown>; client_id?: string };
      if (row?.client_id !== CLIENT && row?.data) { applyRemote(row.data); setC({ synced: Date.now() }); }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_photos', filter: `household_id=eq.${hh}` }, (p) => {
      if (p.eventType === 'DELETE') { const room = (p.old as { room?: string }).room; if (room) { const ph = { ...getState().photos }; delete ph[room]; applyPhotos(Object.entries(ph).map(([r, d]) => ({ room: r, data: d })), true); } }
      else { const row = p.new as { room: string; data: string }; if (getState().photos[row.room] !== row.data) applyPhotos([row], false); }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'household_members', filter: `household_id=eq.${hh}` }, () => void loadMembers())
    .subscribe();
}

function stopSync() {
  live = false;
  stopEnheter();
  stopNarvaro();
  setSharedHome(false);
  if (channel) { void sb.removeChannel(channel); channel = null; }
}

/* ---------- push ---------- */

const b64 = (s: string) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map((c) => c.charCodeAt(0))); };
async function swReg() { return 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration() : undefined; }
async function pushStatus(): Promise<CloudState['push']> {
  const reg = await swReg();
  if (!reg || !('PushManager' in window)) return 'saknas';
  return (await reg.pushManager.getSubscription()) ? 'pa' : 'av';
}
let ownEndpoint: string | null = null;

/** Den här telefonen får push från hushållet, även när appen är stängd. */
export async function enablePush() {
  if (!cs.household || !cs.user) throw new Error('Logga in och välj hushåll först.');
  const reg = await swReg();
  if (!reg || !('PushManager' in window)) throw new Error('Push kräver att Agir Home är installerad på hemskärmen.');
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') throw new Error('Notiser är nekade i telefonens inställningar.');
  const { publicKey } = await (await fetch(PUSH_URL)).json() as { publicKey: string };
  const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(publicKey) });
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await sb.from('push_subscriptions').delete().eq('endpoint', j.endpoint);
  const { error } = await sb.from('push_subscriptions').insert({ household_id: cs.household.id, user_id: cs.user.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
  if (error) throw new Error(swe(error.message));
  ownEndpoint = j.endpoint;
  setC({ push: 'pa' });
}
export async function disablePush() {
  const reg = await swReg();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); }
  ownEndpoint = null;
  setC({ push: (await pushStatus()) });
}

/** Skickar en varning till hushållets andra telefoner (den här telefonen visar sin egen). */
export async function cloudAlert(kind: string, title: string, body: string, url = '/', includeSelf = false) {
  if (!cs.household) return null;
  const { data } = await sb.auth.getSession();
  if (!data.session) return null;
  if (!ownEndpoint) ownEndpoint = (await (await swReg())?.pushManager.getSubscription())?.endpoint ?? null;
  const res = await fetch(PUSH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}`, apikey: KEY },
    body: JSON.stringify({ household_id: cs.household.id, kind, title, body, url, exclude_endpoint: includeSelf ? null : ownEndpoint }),
  });
  return res.ok ? (await res.json()) as { sent: number } : null;
}

/* ---------- start ---------- */

/** Följer ändringar i telefonen från start: före synken markeras de, efter synken skickas de upp. */
function watchApp() {
  lastShared = sharedJson(getState());
  lastOwn = ownJson(getState());
  const SYNCED_KEY = 'agir.synk.v1';
  try {
    // Ändrat sedan förra synken, men vi vet inte exakt när: räkna det som gjort direkt efter synken.
    if (localStorage.getItem(SYNCED_KEY) && localStorage.getItem('agir.synk.egen') !== lastOwn) { dirty = true; dirtyAt = Number(localStorage.getItem('agir.synk.at')) || 0; }
  } catch { /* ingen lagring */ }
  subscribeApp(() => {
    if (applying) return;
    const s = getState();
    const j = sharedJson(s);
    if (j !== lastShared) {
      if (live && cs.household) { window.clearTimeout(saveTimer); saveTimer = window.setTimeout(() => void pushShared(), 1200); }
      else if (ownJson(s) !== lastOwn) { dirty = true; dirtyAt = Date.now(); lastOwn = ownJson(s); }
    }
    if (live && cs.household && s.photos !== lastPhotos) void pushPhotos();
  });
}

export function startCloud() {
  watchApp();
  // Utan hushåll lär sig Agir vanor av telefonens egen historik.
  const vanor = () => { if (!cs.household) raknaLokalaVanor(); };
  setTimeout(vanor, 5000);
  setInterval(vanor, 30 * 60000);
  setAlertForwarder((k, t, b, u) => { void cloudAlert(k, t, b, u).catch(() => {}); });
  sb.auth.onAuthStateChange((_e, session) => {
    const user = session?.user ?? null;
    const changed = user?.id !== cs.user?.id;
    setC({ user, status: user ? 'inloggad' : 'utloggad' });
    if (!user) { stopSync(); setMe(null); setC({ household: null, members: [], hubToken: null, synced: null }); }
    else if (changed) void loadHousehold(false);
  });
}
