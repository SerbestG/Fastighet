import { useSyncExternalStore } from 'react';
import { createAdapter } from '../devices';
import type { AlarmMode, ButtonAction, DeviceKind, DeviceState, DeviceStates } from '../devices/types';
import { defaultState, HOME, isLightLike, PLACEMENTS, ROOMS, roomById, type FloorId, type Placement } from '../home/model';
import { ALARM_MODES, HOME_SCENES, LIGHT_SCENES, type Scene } from '../home/scenes';
import { toast } from '../components/toast';
import { reloadTo } from '../router';
import { fetchOutdoor, fetchPrices, geocode, type Place, type Region } from '../live';
import { showNotify, type NotifyKey } from '../notify';

export type EventCat = 'sak' | 'klim' | 'energi' | 'agir';
export interface HomeEvent {
  id: string;
  at: number;
  cat: EventCat;
  title: string;
  sub: string;
  byAgir?: boolean;
  action?: { label: string; done: string; run: string };
  done?: boolean;
}

/**
 * När: 'time:HH:MM' | 'sun' (solnedgång) | 'cheap' (billigaste elen) | 'home' (Hemma-scenen) | 'leave' (Borta) | 'door' (dörren låses upp) | 'leak'
 * Gör: 'hall' | 'varme' | 'pers' | 'musik' | 'las' | 'scene:<id>' | 'water-off' | 'wake' | 'plug-off:<id>'
 */
export interface Automation { id: string; name: string; sub: string; on: boolean; when?: string; dos?: string[]; lastRun?: number }

/** Schema: tänd valda lampor vid en tid eller vid solen, och släck igen. start/stop: 'time:HH:MM' | 'sunset' | 'sunrise' | '' (aldrig). */
export interface Schedule { id: string; name: string; on: boolean; targets: string[]; value: number; start: string; stop: string; days: number[]; lastStart?: number; lastStop?: number;
  /** Mjukt uppvaknande: ljuset tonar upp så många minuter före starttiden, varmt till neutralt. */
  fade?: number }
/** Vad en knapp gör: 'toggle' | 'allt-av' | 'scene:<id>' | '' (inget). */
export interface ButtonBinding { single: string; double: string; long: string }

export interface Member { id: string; name: string; initial: string; role: string; color: string; desc: string }
export type PermKey = 'ljus' | 'varme' | 'las' | 'larm' | 'kamera' | 'ladd';

export interface AppState {
  ready: boolean;
  online: boolean;
  source: string;
  devices: DeviceStates;
  alarm: AlarmMode;
  /** Utetemperatur från vädret för hemmets ort – null tills en ort är vald och vädret hämtats. */
  outdoor: number | null;
  place: Place | null;
  region: Region;
  prices: { today: number[] | null; tomorrow: number[] | null; at: number };
  price: number;
  scene: string | null;
  lightScene: string | null;
  extra: Placement[];
  events: HomeEvent[];
  automations: Automation[];
  members: Member[];
  perms: Record<string, Record<PermKey, boolean>>;
  onboarded: boolean;
  /** Förnamnet på den som äger appen – står i hälsningen. Frågas i välkomstguiden. */
  ownerName: string;
  wake: string;
  comfort: number;
  dismissed: string[];
  /** Agir-förslag som skjutits upp: id → till och med (ms). */
  snooze: Record<string, number>;
  /** Av-timrar: enhet → tidpunkt (ms). Sparas här så att de överlever omstart, även mot Home Assistant. */
  timers: Record<string, number>;
  autoLockAt: number | null;
  /** Inställningar som bara finns i appen (rörelsevakt, knappar). */
  local: Record<string, Partial<DeviceState>>;
  schedules: Schedule[];
  /** Egna rumsfoton tagna i appen (data-URL), sparas för sig. */
  photos: Record<string, string>;
  /** Utseende: auto (ljust på dagen, mörkt på kvällen), fonster, skog eller kvall. */
  tema: 'auto' | 'sand' | 'sandljus' | 'fonster' | 'skog' | 'kvall';
  /** Närvarosimulering när huset är tomt: lampor tänds och släcks som om någon vore hemma. */
  simulera: boolean;
  buttons: Record<string, ButtonBinding>;
  notify: Record<string, boolean>;
  update: 'ny' | 'natt' | 'klar';
  /** Egna scener som användaren sparat. */
  customScenes: Scene[];
  /** Visningsläge för 3D-huset – delas av alla skärmar. */
  view: { floor: FloorId; mode: '2d' | '3d'; rz: number; rx: number; zoom: number };
}

const APP_KEY = 'agir.app.v2';

// Inga påhittade händelser: Agir börjar med att den installerades.
const SEED_EVENTS: HomeEvent[] = [
  { id: 'start', at: Date.now() - 60000, cat: 'agir', title: `Agir Home installerat · ${HOME.name}`, sub: `${PLACEMENTS.length} enheter i ${ROOMS.length} rum är kopplade.` },
];

const WAKE_SCHEDULE: Schedule = { id: 'sch-vakna', name: 'Mjukt uppvaknande', on: true, targets: ['l1'], value: 80, start: 'time:06:30', stop: 'time:08:00', days: [1, 2, 3, 4, 5], fade: 20 };

const DEFAULT: AppState = {
  ready: false, online: true, source: '', devices: {}, alarm: 'off', outdoor: null, place: null, region: 'SE3', prices: { today: null, tomorrow: null, at: 0 }, price: 0.42,
  scene: 'hemma', lightScene: 'dag', extra: [], events: SEED_EVENTS,
  automations: [
    { id: 'a1', name: 'Godnatt', sub: '23:00 · släck, lås och sänk värmen i sovrummet', on: true },
    { id: 'a2', name: 'När ni går', sub: 'Borta: släck allt, lås och larma', on: true },
    { id: 'a3', name: 'Billig el', sub: 'Värm golven när elen är som billigast', on: true },
    { id: 'a4', name: 'Läcka i badrummet', sub: 'Stäng vattnet och skicka en notis', on: true },
    { id: 'a5', name: 'Solnedgång', sub: 'Tänd utebelysningen på altanen', on: true },
  ],
  members: [
    { id: 'du', name: 'Du', initial: 'D', role: 'Ägare', color: '#EDEDED', desc: 'Ägare · kan ändra allt och bjuda in' },
  ],
  perms: {
    du: { ljus: true, varme: true, las: true, larm: true, kamera: true, ladd: true },
  },

  onboarded: false, ownerName: '', wake: '06:30', comfort: 21.5, dismissed: ['tip-mormor', 'mig-vakna'], snooze: {}, timers: {}, autoLockAt: null, local: {},
  schedules: [
    WAKE_SCHEDULE,
    { id: 'sch1', name: 'Entré på morgonen', on: true, targets: ['l4'], value: 60, start: 'time:06:45', stop: 'time:08:30', days: [1, 2, 3, 4, 5] },
    { id: 'sch2', name: 'Utebelysning', on: true, targets: ['r2'], value: 100, start: 'sunset', stop: 'time:23:30', days: [0, 1, 2, 3, 4, 5, 6] },
  ],
  buttons: { bt1: { single: 'allt-av', double: 'scene:natt', long: '' } },
  photos: {},
  tema: 'auto',
  simulera: false,
  notify: { lacka: true, las: true, larm: true, agir: true, pris: false },
  update: 'ny',
  customScenes: [],
  view: { floor: 'e', mode: '3d', rz: -38, rx: 56, zoom: 0.8 },
};

const PERSISTED: (keyof AppState)[] = ['scene', 'lightScene', 'extra', 'events', 'automations', 'members', 'perms', 'onboarded', 'ownerName', 'wake', 'comfort', 'dismissed', 'notify', 'update', 'view', 'customScenes', 'snooze', 'timers', 'autoLockAt', 'local', 'place', 'region', 'schedules', 'buttons', 'tema', 'simulera'];

const PHOTO_KEY = 'agir.foto.v1';

/** Nytt i senare versioner läggs till hos den som redan har appen. */
function migrate(a: AppState): AppState {
  if (!a.dismissed.includes('mig-vakna') && !a.schedules.some((x) => x.id === 'sch-vakna')) {
    a = { ...a, schedules: [WAKE_SCHEDULE, ...a.schedules], dismissed: [...a.dismissed, 'mig-vakna'] };
  }
  return a;
}

/** Sparar ett eget foto för ett rum (null = tillbaka till Agirs bild). */
export function setRoomPhoto(room: string, dataUrl: string | null) {
  const photos = { ...state.photos };
  if (dataUrl) photos[room] = dataUrl; else delete photos[room];
  try { localStorage.setItem(PHOTO_KEY, JSON.stringify(photos)); }
  catch { toast('Telefonen har inte plats för fler foton.'); return false; }
  set({ photos });
  return true;
}

function loadApp(): AppState {
  try {
    const raw = localStorage.getItem(APP_KEY);
    const photos = (() => { try { return JSON.parse(localStorage.getItem(PHOTO_KEY) || '{}'); } catch { return {}; } })();
    if (raw) return migrate({ ...DEFAULT, ...JSON.parse(raw), ready: false, devices: {}, photos });
    return { ...DEFAULT, photos };
  } catch { /* börja om */ }
  return DEFAULT;
}

let state: AppState = loadApp();
const subs = new Set<() => void>();
let saveTimer: number | undefined;

function set(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  subs.forEach((f) => f());
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try { localStorage.setItem(APP_KEY, JSON.stringify(Object.fromEntries(PERSISTED.map((k) => [k, state[k]])))); } catch { /* ignoreras */ }
  }, 250);
}

export const getState = () => state;
export const subscribeApp = (f: () => void) => subscribe(f);
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function useApp<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

/* ---------- enhetskälla ---------- */

const adapter = createAdapter((id) => placement(id)?.kind);

export async function boot() {
  adapter.subscribe((e) => {
    if (e.type === 'device') {
      const before = state.devices[e.id];
      set((s) => ({ devices: { ...s.devices, [e.id]: { ...e.state, ...s.local[e.id] } } }));
      if (e.state.lastMotion && e.state.lastMotion !== before?.lastMotion) onMotion(e.id);
      if (e.state.alert && !before?.alert && placement(e.id)?.kind === 'leak') {
        trigger('leak');
        const r = roomById(placement(e.id)!.room)?.name ?? '';
        logEvent('sak', 'Vattenläcka', `${r} · läckagevakten larmar.`);
        notify('lacka', `Vattenläcka i ${r.toLowerCase()}`, 'Läckagevakten larmar. Öppna appen för att stänga av vattnet.', '/sakerhet');
      }
    }
    else if (e.type === 'alarm') set({ alarm: e.mode });
    else if (e.type === 'connection') set({ online: e.online });
  });
  try {
    const snap = await adapter.connect();
    const devices = { ...snap.devices };
    for (const [id, l] of Object.entries(state.local)) if (devices[id]) devices[id] = { ...devices[id], ...l };
    for (const [id, at] of Object.entries(state.timers)) if (devices[id]) devices[id] = { ...devices[id], timerUntil: at };
    set({ ready: true, source: adapter.label, devices, alarm: snap.alarm, outdoor: snap.outdoor ?? state.outdoor, price: snap.pricePerKwh ?? state.price });
    resumeTimers();
    void refreshLive();
    window.setInterval(() => void refreshLive(), 15 * 60000);
    // iOS pausar sidan i bakgrunden – kör det som hunnit gå ut när appen öppnas igen.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumeTimers(); });
  } catch {
    set({ ready: true, online: false, source: adapter.label });
  }
}

/* ---------- placeringar ---------- */

export const allPlacements = (s: AppState = state) => [...PLACEMENTS, ...s.extra];
export const placement = (id: string, s: AppState = state) => allPlacements(s).find((p) => p.id === id);

/* ---------- åtgärder ---------- */

function optimistic(patches: Record<string, Partial<DeviceState>>) {
  set((s) => {
    const devices = { ...s.devices };
    for (const [id, p] of Object.entries(patches)) if (devices[id]) devices[id] = { ...devices[id], ...p, changedAt: Date.now() };
    return { devices };
  });
}

let autoLock: number | undefined;
const offTimers = new Map<string, number>();

/** Stänger av en enhet vid en viss tidpunkt (timer på relä, plugg och lampor). */
function scheduleOff(id: string, at: number) {
  window.clearTimeout(offTimers.get(id));
  if (state.timers[id] !== at) set((s) => ({ timers: { ...s.timers, [id]: at } }));
  const run = () => {
    offTimers.delete(id);
    if (state.timers[id] !== at) return;
    clearTimer(id);
    const d = state.devices[id];
    if (!d || !d.on) return;
    optimistic({ [id]: { on: false, timerUntil: undefined } });
    send(id, { on: false });
    const p = placement(id);
    if (p) logEvent('energi', `${p.name} stängdes av`, 'Timern gick ut.', true);
  };
  const ms = at - Date.now();
  if (ms <= 0) run(); else offTimers.set(id, window.setTimeout(run, Math.min(ms, 2 ** 31 - 1)));
}

function clearTimer(id: string) {
  window.clearTimeout(offTimers.get(id));
  offTimers.delete(id);
  if (id in state.timers) set((s) => { const t = { ...s.timers }; delete t[id]; return { timers: t }; });
}

function scheduleAutoLock(id: string, at: number) {
  window.clearTimeout(autoLock);
  if (state.autoLockAt !== at) set({ autoLockAt: at });
  autoLock = window.setTimeout(() => {
    set({ autoLockAt: null });
    if (state.devices[id] && !state.devices[id].on) {
      optimistic({ [id]: { on: true } });
      send(id, { on: true });
      logEvent('sak', 'Ytterdörren låstes', 'Agir låste två minuter efter att den låstes upp.', true);
    }
  }, Math.max(0, at - Date.now()));
}

/** Startar om timrar och autolåsning efter omstart eller när appen kommer tillbaka från bakgrunden. */
function resumeTimers() {
  for (const [id, at] of Object.entries(state.timers)) scheduleOff(id, at);
  const lock = allPlacements().find((p) => p.kind === 'lock');
  if (state.autoLockAt && lock) scheduleAutoLock(lock.id, state.autoLockAt);
}

/** Skickar till enheten; misslyckas det rullas ändringen tillbaka och användaren får veta. */
function send(id: string, patch: Partial<DeviceState>, prev?: DeviceState) {
  adapter.setDevice(id, patch).catch(() => {
    if (prev) set((s) => ({ devices: { ...s.devices, [id]: prev } }));
    toast(`${placement(id)?.name ?? 'Enheten'} svarar inte. Försök igen om en stund.`);
  });
}

/* Rörelsevakten: tänder rummet när någon kommer in och det är mörkt, släcker när det blivit tomt. */
const motionOff = new Map<string, number>();
const motionLit = new Map<string, string[]>();
function onMotion(id: string) {
  const p = placement(id);
  const d = state.devices[id];
  if (p?.kind === 'motion' && state.alarm === 'full') {
    const r = roomById(p.room)?.name ?? '';
    logEvent('sak', 'Larmet går', `Rörelse i ${r.toLowerCase()} medan huset är larmat.`);
    notify('larm', 'Larmet går', `Rörelse i ${r.toLowerCase()} medan huset är larmat.`, '/sakerhet');
  }
  if (!p || p.kind !== 'motion' || !d?.on) return;
  const hour = new Date().getHours();
  const dark = hour >= 16 || hour < 8 || (d.lux ?? 100) < 20;
  const lamps = allPlacements().filter((x) => x.room === p.room && isLightLike(x));
  const allOff = lamps.every((l) => !state.devices[l.id]?.on);
  const night = hour >= 23 || hour < 6;
  if (allOff && dark && lamps.length) {
    const level = night ? 8 : 70;
    setMany(Object.fromEntries(lamps.map((l) => [l.id, { on: true, value: level }])));
    motionLit.set(p.room, lamps.map((l) => l.id));
    logEvent('agir', `${roomById(p.room)?.name} tändes`, night ? 'Rörelse i natt · svagt nattljus.' : 'Rörelse och mörkt.', true);
  }
  // Släck bara det Agir själv tände, efter vald tid utan rörelse.
  const lit = motionLit.get(p.room);
  if (!lit) return;
  window.clearTimeout(motionOff.get(p.room));
  motionOff.set(p.room, window.setTimeout(() => {
    setMany(Object.fromEntries(lit.map((l) => [l, { on: false }])));
    motionLit.delete(p.room);
  }, Math.max(1, d.value) * 60000));
}

const ACTION_LABEL: Record<ButtonAction, string> = { toggle: 'Tänd/släck rummet', natt: 'Godnatt', 'allt-av': 'Allt av', film: 'Film' };
export const BUTTON_ACTIONS = (Object.keys(ACTION_LABEL) as ButtonAction[]).map((id) => ({ id, label: ACTION_LABEL[id] }));

/** Vad som händer när någon trycker på en trådlös knapp. */
export function pressButton(id: string) {
  pressButtonAs(id, 'single');
}

export function setDevice(id: string, patch: Partial<DeviceState>) {
  // Släcks enheten tas timern bort; sätts en ny timer schemaläggs den.
  if (patch.on === false && state.devices[id]?.timerUntil) patch = { ...patch, timerUntil: undefined };
  const prev = state.devices[id];
  optimistic({ [id]: patch });
  const { timerUntil, ...toDevice } = patch;
  if (Object.keys(toDevice).length) send(id, toDevice, prev);
  if (timerUntil) scheduleOff(id, timerUntil);
  else if (patch.on === false || ('timerUntil' in patch && !timerUntil)) clearTimer(id);
  const p = placement(id);
  // Rörelsevaktens och knapparnas inställningar finns bara i appen – spara dem här.
  if (p && (p.kind === 'motion' || p.kind === 'button')) {
    const keep: Partial<DeviceState> = {};
    if (patch.on !== undefined) keep.on = patch.on;
    if (patch.value !== undefined) keep.value = patch.value;
    if (patch.mode !== undefined) keep.mode = patch.mode;
    set((s) => ({ local: { ...s.local, [id]: { ...s.local[id], ...keep } } }));
  }
  if (p?.kind === 'lock' && patch.on !== undefined) {
    logEvent('sak', patch.on ? 'Ytterdörren låstes' : 'Ytterdörren låstes upp', 'Från appen.');
    if (!patch.on) trigger('door');
    // Agir låser igen efter två minuter, som appen lovar – även om appen startas om.
    if (!patch.on) scheduleAutoLock(id, Date.now() + 120000);
    else { window.clearTimeout(autoLock); set({ autoLockAt: null }); }
  }
  if (p?.kind === 'leak' && patch.on === false) logEvent('sak', 'Vattnet stängdes av', `${roomById(p.room)?.name} · från appen.`);
}

export function setMany(patches: Record<string, Partial<DeviceState>>) {
  // En scen som släcker något tar också bort dess gamla timer.
  for (const [id, p] of Object.entries(patches)) if (p.on === false || p.on === true) clearTimer(id);
  patches = Object.fromEntries(Object.entries(patches).map(([id, p]) => [id, p.on !== undefined ? { ...p, timerUntil: undefined } : p]));
  optimistic(patches);
  adapter.setMany(patches).catch(() => toast('Några enheter svarade inte. Försök igen om en stund.'));
}

export function applyScene(sc: Scene, kind: 'home' | 'light' = 'home') {
  const others = sc.offOthers
    ? Object.fromEntries(allPlacements().filter((p) => isLightLike(p) && !(p.id in sc.patches)).map((p) => [p.id, { on: false }]))
    : {};
  setMany({ ...others, ...sc.patches });
  if (sc.alarm) setAlarm(sc.alarm, false);
  if (kind === 'home') set({ scene: sc.id });
  else set({ lightScene: sc.id });
  if (sc.id === 'hemma') trigger('home');
  if (sc.id === 'borta') trigger('leave');
  logEvent('agir', `Scenen ${sc.label} startade`, 'Från appen.');
}

/** Egna scener först: en inbyggd scen som ändrats i appen sparas som egen med samma id. */
export function sceneById(id: string) {
  return [...state.customScenes, ...HOME_SCENES, ...LIGHT_SCENES].find((s) => s.id === id);
}

/** Scenerna på Hem: de inbyggda (med kundens ändringar) och sedan de egna. */
export function homeScenes(s: AppState = state): Scene[] {
  const built = new Set(HOME_SCENES.map((x) => x.id));
  return [...HOME_SCENES.map((b) => s.customScenes.find((c) => c.id === b.id) ?? b), ...s.customScenes.filter((c) => !built.has(c.id) && !LIGHT_SCENES.some((l) => l.id === c.id))];
}

export function setAlarm(mode: AlarmMode, log = true) {
  set({ alarm: mode });
  adapter.setAlarm(mode).catch(() => toast('Larmet svarar inte. Försök igen om en stund.'));
  if (log) logEvent('sak', ALARM_MODES.find((m) => m.id === mode)!.label, mode === 'off' ? 'Larmet stängdes av.' : 'Larmet slogs på.');
}

export function addDevice(kind: DeviceKind, room: string, name: string, product?: string, variant?: string) {
  const rm = roomById(room)!;
  const n = state.extra.length;
  const id = `x${Date.now().toString(36)}`;
  const pl: Placement = {
    id, kind, room, floor: rm.floor, name, product, variant,
    x: Math.round(rm.x + rm.w * (0.3 + 0.4 * ((n * 0.37) % 1))),
    y: Math.round(rm.y + rm.h * 0.4),
  };
  const st = defaultState(kind);
  set((s) => ({ extra: [...s.extra, pl], devices: { ...s.devices, [id]: st } }));
  void adapter.addDevice(id, st);
  logEvent('agir', `${name} tillagd`, `${rm.name} · Matter över Thread.`);
  return pl;
}

export function logEvent(cat: EventCat, title: string, sub: string, byAgir = false) {
  set((s) => ({ events: [{ id: `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, at: Date.now(), cat, title, sub, byAgir }, ...s.events].slice(0, 80) }));
}

export function markEventDone(id: string) {
  set((s) => ({ events: s.events.map((e) => (e.id === id ? { ...e, done: true } : e)) }));
}

export const setView = (v: Partial<AppState['view']>) => set((s) => ({ view: { ...s.view, ...v } }));
export const dismiss = (id: string) => set((s) => ({ dismissed: [...s.dismissed, id] }));
/** "Inte nu" på Agirs förslag: tyst i två timmar, sedan får Agir säga till igen. */
export const snooze = (id: string, hours = 2) => set((s) => ({ snooze: { ...s.snooze, [id]: Date.now() + hours * 3600000 } }));
export const patchApp = (p: Partial<AppState>) => set(p);

export function toggleAutomation(id: string) {
  set((s) => ({ automations: s.automations.map((a) => (a.id === id ? { ...a, on: !a.on } : a)) }));
}
export function addAutomation(name: string, sub: string, when?: string, dos?: string[]) {
  set((s) => ({ automations: [{ id: `a${Date.now().toString(36)}`, name, sub, on: true, when, dos }, ...s.automations] }));
}

/* ---------- automationerna körs på riktigt ---------- */

// Automationer från tidigare versioner saknar när/gör – de får sina regler här.
const SEED_RULES: Record<string, { when: string; dos: string[] }> = {
  a1: { when: 'time:23:00', dos: ['scene:natt'] },
  a2: { when: 'leave', dos: ['las'] },
  a3: { when: 'cheap', dos: ['cheap'] },
  a4: { when: 'leak', dos: ['water-off'] },
  a5: { when: 'sun', dos: ['ute'] },
};
const rule = (a: Automation) => (a.when ? { when: a.when, dos: a.dos ?? [] } : SEED_RULES[a.id]);

/** Ungefärlig solnedgång i Mellansverige per månad (timme, minut). */
const SUNSET: [number, number][] = [[15, 15], [16, 20], [17, 45], [19, 55], [21, 5], [22, 0], [21, 45], [20, 40], [19, 15], [17, 50], [15, 55], [14, 55]];

function runAction(d: string) {
  const P = allPlacements();
  const first = (k: DeviceKind) => P.find((p) => p.kind === k);
  if (d.startsWith('scene:')) { const sc = sceneById(d.slice(6)); if (sc) applyScene(sc, LIGHT_SCENES.includes(sc) ? 'light' : 'home'); return; }
  if (d.startsWith('plug-off:')) { setDevice(d.slice(9), { on: false }); return; }
  switch (d) {
    case 'hall': { const l = P.find((p) => p.room === 'entre' && isLightLike(p)); if (l) setDevice(l.id, { on: true, value: 60 }); return; }
    case 'ute': P.filter((p) => p.room === 'altan' && (p.kind === 'relay' || isLightLike(p))).forEach((p) => setDevice(p.id, { on: true })); return;
    // Höj till komforttemperaturen – inte +1° varje gång, så att det aldrig drar iväg.
    case 'varme': P.filter((p) => p.kind === 'heat').forEach((p) => { const st = state.devices[p.id]; if (st && st.value < state.comfort) setDevice(p.id, { on: true, mode: 'comfort', value: state.comfort }); }); return;
    case 'pers': P.filter((p) => p.kind === 'blind').forEach((p) => setDevice(p.id, { on: true, value: 0 })); return;
    case 'musik': { const m = first('media'); if (m) setDevice(m.id, { on: true }); return; }
    case 'las': { const l = first('lock'); if (l && !state.devices[l.id]?.on) setDevice(l.id, { on: true }); return; }
    case 'water-off': P.filter((p) => p.kind === 'leak').forEach((p) => setDevice(p.id, { on: false })); return;
    case 'wake': P.filter((p) => p.room === 'sov' && isLightLike(p)).forEach((p) => setDevice(p.id, { on: true, value: 30, tone: 'auto' })); return;
    case 'cheap': {
      const c = first('charger'); if (c && state.devices[c.id]?.mode === 'smart') logEvent('energi', 'Billig el: laddar bilen', 'Smart laddning startade.', true);
      return;
    }
  }
}

export function runAutomation(a: Automation, reason = '') {
  const r = rule(a);
  if (!r || !a.on) return;
  r.dos.forEach(runAction);
  set((s) => ({ automations: s.automations.map((x) => (x.id === a.id ? { ...x, lastRun: Date.now() } : x)) }));
  logEvent('agir', `Automation: ${a.name}`, reason || a.sub, true);
}

/** Kör alla aktiva automationer som har en viss händelse som "När". */
export function trigger(event: string) {
  state.automations.filter((a) => a.on && rule(a)?.when === event).forEach((a) => runAutomation(a));
}

// Tidsstyrda automationer kontrolleras varje halvminut.
function tick() {
  const now = new Date();
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const [sh, sm] = SUNSET[now.getMonth()];
  const sun = now.getHours() === sh && now.getMinutes() === sm;
  const cheap = hm === '02:00';
  tickSchedules(now);
  tickSimulation(now);
  tickUnlocked();
  for (const a of state.automations) {
    const r = rule(a);
    if (!r || !a.on || (a.lastRun && Date.now() - a.lastRun < 90000)) continue;
    if (r.when === `time:${hm}` || (r.when === 'sun' && sun) || (r.when === 'cheap' && cheap)) runAutomation(a);
  }
}
window.setInterval(tick, 30000);
export function togglePerm(member: string, key: PermKey) {
  set((s) => ({ perms: { ...s.perms, [member]: { ...s.perms[member], [key]: !s.perms[member][key] } } }));
}

export function resetDemo() {
  try { localStorage.removeItem(APP_KEY); localStorage.removeItem('agir.mock.v2'); } catch { /* ignoreras */ }
  reloadTo('/');
}

/* ---------- egna scener ---------- */

/** Sparar hur de valda enheterna står just nu som en scen. */
/** Skapar eller uppdaterar en egen scen med exakta lägen per enhet. */
export function upsertScene(sc: Scene) {
  set((s) => ({ customScenes: s.customScenes.some((x) => x.id === sc.id) ? s.customScenes.map((x) => (x.id === sc.id ? sc : x)) : [...s.customScenes, sc] }));
  logEvent('agir', `Scen sparad: ${sc.label}`, `${Object.keys(sc.patches).length} enheter.`);
}

/* ---------- scheman ---------- */

/** Ungefärlig soluppgång i Mellansverige per månad (timme, minut). */
const SUNRISE: [number, number][] = [[8, 40], [7, 50], [6, 35], [6, 10], [4, 50], [3, 50], [4, 10], [5, 20], [6, 30], [7, 35], [7, 45], [8, 40]];
export function sunTime(kind: 'sunset' | 'sunrise', d = new Date()) {
  const [h, m] = (kind === 'sunset' ? SUNSET : SUNRISE)[d.getMonth()];
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
const resolveAt = (spec: string, d = new Date()) => (spec.startsWith('time:') ? spec.slice(5) : spec === 'sunset' || spec === 'sunrise' ? sunTime(spec, d) : null);

export function upsertSchedule(sc: Schedule) {
  set((s) => ({ schedules: s.schedules.some((x) => x.id === sc.id) ? s.schedules.map((x) => (x.id === sc.id ? sc : x)) : [...s.schedules, sc] }));
}
export const deleteSchedule = (id: string) => set((s) => ({ schedules: s.schedules.filter((x) => x.id !== id) }));
export const toggleSchedule = (id: string) => set((s) => ({ schedules: s.schedules.map((x) => (x.id === id ? { ...x, on: !x.on } : x)) }));

function runSchedule(sc: Schedule, phase: 'start' | 'stop') {
  const P = allPlacements();
  setMany(Object.fromEntries(sc.targets.filter((id) => P.some((p) => p.id === id)).map((id) => {
    const p = P.find((x) => x.id === id)!;
    return [id, phase === 'start' ? { on: true, ...(isLightLike(p) ? { value: sc.value } : {}) } : { on: false }];
  })));
  set((s) => ({ schedules: s.schedules.map((x) => (x.id === sc.id ? { ...x, [phase === 'start' ? 'lastStart' : 'lastStop']: Date.now() } : x)) }));
  logEvent('agir', `Schema: ${sc.name}`, phase === 'start' ? `Tändes ${sc.targets.length > 1 ? `(${sc.targets.length} enheter)` : ''}`.trim() : 'Släcktes.', true);
}

/** Under uppvakningen: sätt ljuset efter hur långt in i tonningen vi är. */
function fadeStep(sc: Schedule, now: Date) {
  const at = resolveAt(sc.start, now);
  if (!at || !sc.fade) return;
  const [h, m] = at.split(':').map(Number);
  const target = new Date(now); target.setHours(h, m, 0, 0);
  const left = (target.getTime() - now.getTime()) / 60000;
  if (left <= 0 || left > sc.fade) return;
  const f = 1 - left / sc.fade;
  const v = Math.max(1, Math.round(sc.value * f * f));
  const P = allPlacements();
  const patch = Object.fromEntries(sc.targets.filter((id) => { const p = P.find((x) => x.id === id); return p && isLightLike(p) && state.devices[id]?.value !== v; })
    .map((id) => [id, { on: true, value: v, tone: f < 0.6 ? 'warm' as const : 'neutral' as const }]));
  if (Object.keys(patch).length) setMany(patch);
}

function tickSchedules(now: Date) {
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  for (const sc of state.schedules) {
    if (!sc.on || !sc.days.includes(now.getDay())) continue;
    if (sc.fade) fadeStep(sc, now);
    if (resolveAt(sc.start, now) === hm && !(sc.lastStart && Date.now() - sc.lastStart < 90000)) runSchedule(sc, 'start');
    if (sc.stop && resolveAt(sc.stop, now) === hm && !(sc.lastStop && Date.now() - sc.lastStop < 90000)) runSchedule(sc, 'stop');
  }
}

/* ---------- notiser ---------- */

/** Skickar en notis till telefonen om den sortens notis är påslagen i Inställningar. */
let forward: ((key: NotifyKey, title: string, body: string, url: string) => void) | null = null;
/** Molnet registrerar sig här så att varningar även når hushållets andra telefoner. */
export const setAlertForwarder = (f: typeof forward) => { forward = f; };

export function notify(key: NotifyKey, title: string, body: string, url = '/', force = false) {
  if (!state.notify[key] && key !== 'lacka') return Promise.resolve(false);
  if (!force && key !== 'agir') forward?.(key, title, body, url);
  return showNotify(key, title, body, { url, force });
}

let unlockedSince: number | null = null;
let unlockedSent = false;
/** Dörren har stått olåst i 10 minuter: säg till en gång. */
function tickUnlocked() {
  const lock = allPlacements().find((p) => p.kind === 'lock');
  const open = !!lock && state.devices[lock.id] && !state.devices[lock.id].on;
  if (!open) { unlockedSince = null; unlockedSent = false; return; }
  unlockedSince ??= Date.now();
  if (!unlockedSent && Date.now() - unlockedSince >= 10 * 60000) {
    unlockedSent = true;
    void notify('las', 'Ytterdörren är olåst', 'Den har stått olåst i 10 minuter. Tryck för att låsa.', '/sakerhet');
  }
}

/* ---------- närvarosimulering ---------- */

let simNext = 0;
const simLit = new Set<string>();
/**
 * När huset är larmat (Borta) och simuleringen är på: från solnedgången till 23:30 tänds
 * och släcks lampor i kök, sovrum och entré med 10–35 minuters mellanrum, som om någon vore hemma.
 */
function tickSimulation(now: Date) {
  const away = state.simulera && state.alarm === 'full';
  const m = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = SUNSET[now.getMonth()];
  const evening = m >= sh * 60 + sm && m < 23 * 60 + 30;
  if (!away || !evening) {
    if (simLit.size) { setMany(Object.fromEntries([...simLit].map((id) => [id, { on: false }]))); simLit.clear(); }
    return;
  }
  if (Date.now() < simNext) return;
  simNext = Date.now() + (10 + Math.random() * 25) * 60000;
  const cands = allPlacements().filter((p) => ['kok', 'sov', 'entre'].includes(p.room) && isLightLike(p));
  if (!cands.length) return;
  const p = cands[Math.floor(Math.random() * cands.length)];
  const on = !state.devices[p.id]?.on;
  setDevice(p.id, on ? { on: true, value: 40 + Math.round(Math.random() * 40) } : { on: false });
  if (on) simLit.add(p.id); else simLit.delete(p.id);
}
export const setSimulera = (on: boolean) => { set({ simulera: on }); simNext = 0; };

/* ---------- säkerhetskopia ---------- */

const BACKUP_KEYS: (keyof AppState)[] = ['customScenes', 'schedules', 'buttons', 'automations', 'ownerName', 'tema', 'simulera', 'place', 'region', 'comfort', 'local', 'extra', 'photos'];
/** Hemmets inställningar som en fil: scener, scheman, knappar, foton m.m. Kan läsas in i en annan telefon. */
export function exportHome() {
  return JSON.stringify({ agir: 1, hem: HOME.name, at: new Date().toISOString(), data: Object.fromEntries(BACKUP_KEYS.map((k) => [k, state[k]])) });
}
export function importHome(text: string) {
  const j = JSON.parse(text) as { agir?: number; data?: Partial<AppState> };
  if (j.agir !== 1 || !j.data) throw new Error('Det här är ingen Agir-fil.');
  const patch = Object.fromEntries(Object.entries(j.data).filter(([k]) => BACKUP_KEYS.includes(k as keyof AppState))) as Partial<AppState>;
  if (patch.photos) { try { localStorage.setItem(PHOTO_KEY, JSON.stringify(patch.photos)); } catch { delete patch.photos; } }
  set(patch);
  logEvent('agir', 'Inställningar inlästa', 'Från en säkerhetskopia.');
}

/* ---------- knappar ---------- */

export function bindButton(id: string, press: keyof ButtonBinding, action: string) {
  set((s) => ({ buttons: { ...s.buttons, [id]: { ...(s.buttons[id] ?? { single: 'toggle', double: '', long: '' }), [press]: action } } }));
}
export const buttonBinding = (id: string): ButtonBinding => state.buttons[id] ?? { single: (state.devices[id]?.mode as string) ?? 'toggle', double: '', long: '' };

/** Ett tryck, dubbelklick eller långt tryck på en trådlös knapp. */
export function pressButtonAs(id: string, press: keyof ButtonBinding) {
  const p = placement(id);
  if (!p) return;
  const a = buttonBinding(id)[press];
  const what = press === 'single' ? 'Ett tryck' : press === 'double' ? 'Dubbelklick' : 'Långt tryck';
  if (!a) { toast(`${what}: inget kopplat.`); return; }
  if (a === 'toggle') {
    const lamps = allPlacements().filter((x) => x.room === p.room && isLightLike(x));
    const on = lamps.some((l) => state.devices[l.id]?.on);
    setMany(Object.fromEntries(lamps.map((l) => [l.id, { on: !on, value: state.devices[l.id]?.value || 70 }])));
  } else if (a === 'allt-av') {
    setMany(Object.fromEntries(allPlacements().filter((x) => isLightLike(x) && state.devices[x.id]?.on).map((x) => [x.id, { on: false }])));
  } else if (a.startsWith('scene:')) {
    const sc = sceneById(a.slice(6));
    if (sc) applyScene(sc);
  }
  logEvent('agir', `${p.name}: ${what}`, `${actionLabel(a)} · ${roomById(p.room)?.name}.`);
}
export function actionLabel(a: string) {
  if (!a) return 'Inget';
  if (a === 'toggle') return 'Tänd/släck rummet';
  if (a === 'allt-av') return 'Släck allt';
  if (a.startsWith('scene:')) return sceneById(a.slice(6))?.label ?? 'Scen';
  return a;
}

export function saveScene(label: string, ids: string[], dot: string) {
  const patches: Scene['patches'] = {};
  for (const id of ids) {
    const d = state.devices[id];
    if (!d) continue;
    patches[id] = d.on ? { on: true, value: d.value, ...(d.tone ? { tone: d.tone } : {}) } : { on: false };
  }
  const sc: Scene = { id: `s${Date.now().toString(36)}`, label, dot, patches, say: `Scenen ${label} är på.` };
  set((s) => ({ customScenes: [...s.customScenes, sc], scene: sc.id }));
  logEvent('agir', `Ny scen: ${label}`, `${ids.length} enheter.`);
  return sc;
}

export function deleteScene(id: string) {
  set((s) => ({ customScenes: s.customScenes.filter((x) => x.id !== id), scene: s.scene === id ? null : s.scene, lightScene: s.lightScene === id ? null : s.lightScene }));
}

/* ---------- riktiga data: spotpris och väder ---------- */

/** Hämtar dagens och morgondagens spotpris samt utetemperaturen. Misslyckas något behålls det gamla. */
export async function refreshLive() {
  const today = new Date(), tomorrow = new Date(Date.now() + 86400000);
  try {
    const [a, b] = await Promise.all([fetchPrices(state.region, today), fetchPrices(state.region, tomorrow).catch(() => null)]);
    set({ prices: { today: a?.hours ?? null, tomorrow: b?.hours ?? null, at: Date.now() } });
  } catch { /* offline eller spärrat – appen räknar med ett typiskt dygn */ }
  if (state.place) {
    try { set({ outdoor: Math.round((await fetchOutdoor(state.place)) * 10) / 10 }); } catch { /* behåll senaste */ }
  }
}

export function setRegion(region: Region) {
  set({ region, prices: { today: null, tomorrow: null, at: 0 } });
  void refreshLive();
}

/** Sätter hemmets ort för vädret. Returnerar ortens namn, eller null om den inte hittades. */
export async function setPlace(name: string) {
  const p = await geocode(name);
  if (!p) return null;
  set({ place: p, outdoor: null });
  void refreshLive();
  return p.name;
}
