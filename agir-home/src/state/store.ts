import { useSyncExternalStore } from 'react';
import { createAdapter, loadHAConfig } from '../devices';
import type { AlarmMode, ButtonAction, DeviceKind, DeviceState, DeviceStates } from '../devices/types';
import { defaultState, HOME, isLightLike, PLACEMENTS, ROOMS, roomById, type FloorId, type Placement } from '../home/model';
import { ALARM_MODES, HOME_SCENES, LIGHT_SCENES, type Scene } from '../home/scenes';
import { toast } from '../components/toast';
import { fraga } from '../components/Bekrafta';
import { reloadTo } from '../router';
import { fetchOutdoor, fetchPrices, geocode, type Place, type Region } from '../live';
import { showNotify, type NotifyKey } from '../notify';
import { cheapestWindow, priceHours } from './derived';
import { husLage, varningar, type Handling, type Narvaro, type VaneForslag } from '../agir/smart';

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
export interface Automation { id: string; name: string; sub: string; on: boolean; when?: string; dos?: string[]; lastRun?: number; /** Bara dessa veckodagar (0 = söndag). Saknas: alla dagar. */ days?: number[] }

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
  tema: 'auto' | 'gryning' | 'skymning' | 'sand' | 'sandljus' | 'fonster' | 'skog' | 'kvall';
  /** Närvarosimulering när huset är tomt: lampor tänds och släcks som om någon vore hemma. */
  simulera: boolean;
  /** Telefonen som kör hushållets automationer (så att de inte körs en gång per öppen telefon). */
  runner: string | null;
  /** Golvvärme som Agir sänkt för att elen är dyr: id → börvärdet innan. */
  ecoSank: Record<string, number>;
  runnerName: string;
  /** Har telefonen som kör automationerna riktiga enheter? */
  runnerRiktig: boolean;
  /** När telefonen som kör senast hördes av (ms). Har den tystnat tar en annan över. */
  runnerSeen: number;
  /** Hemmets läge (för hemma/borta). Bara själva punkten – telefonerna skickar aldrig sin position, bara om de är hemma. */
  hem: { lat: number; lon: number } | null;
  /** Hemma/borta automatiskt: släck, lås och larma när sista går, välkomna när någon kommer hem. */
  autoNarvaro: boolean;
  /** Hushållets läge som Agir senast agerade på (så att det bara händer en gång). */
  husLage: 'hemma' | 'borta' | 'okant' | null;
  /** Vem som är hemma just nu (från molnet, sparas inte). */
  narvaro: Narvaro[];
  /** Vanor Agir sett, som förslag (räknas fram, sparas inte). */
  vaneForslag: VaneForslag[];
  /** Enheter som nyss ändrades någon annanstans (annan telefon, strömbrytare, hubben): id → när. För en kort puls i appen. */
  puls: Record<string, number>;
  /** När Agir Hub senast hördes av (ms). Hubben kör automationerna så länge den lever. */
  hubSeen: number;
  /** Kartan till Home Assistant (Agir-id → entitet), delad så att Agir Hub vet vilka enheter som är riktiga. */
  haMap: Record<string, string>;
  buttons: Record<string, ButtonBinding>;
  notify: Record<string, boolean>;
  update: 'ny' | 'natt' | 'klar';
  /** Egna scener som användaren sparat. */
  customScenes: Scene[];
  /** Visningsläge för 3D-huset – delas av alla skärmar. */
  view: { floor: FloorId; mode: '2d' | '3d'; rz: number; rx: number; zoom: number };
  /** Molnets bild av riktiga enheter (bekräftat läge, begärt läge, varifrån). Sparas inte. */
  moln: Record<string, MolnLage>;
  /** Lås som den här telefonen bett om att låsa/låsa upp och väntar svar från låset på. Sparas inte. */
  begart: Record<string, { on: boolean; at: number; kommandoId?: number }>;
}

/**
 * Hushållets bild av en riktig enhet (device_state i molnet).
 *   confirmed  läget kommer från Agir Hub, som ser enheten i Home Assistant
 *   source     'hub' | 'client' (telefonen som kör hushållet) | 'simulated' | 'legacy'
 *   requested  det senast godkända kommandot, tills enheten bekräftat det
 *   version    radens ålder (ms): en äldre rad som kommer fram sent får aldrig skriva över en nyare
 */
export interface MolnLage { confirmed: boolean; source: string; online: boolean | null; requested: Partial<DeviceState> | null; requestedAt: number; version: number; lastError: string | null; lastCommandId: number | null }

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
    { id: 'a1', name: 'Godnatt', sub: '23:00 · släck allt utom entrén, lås och slå på skalskyddet', on: true },
    { id: 'a2', name: 'När ni går', sub: 'När du trycker Borta: lås dörren', on: true },
    { id: 'a3', name: 'Billig el', sub: 'Starta smart laddning när elen är som billigast', on: true },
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
  runner: null,
  runnerRiktig: false,
  runnerSeen: 0,
  hem: null,
  autoNarvaro: true,
  husLage: null,
  narvaro: [],
  vaneForslag: [],
  puls: {},
  hubSeen: 0,
  haMap: {},
  ecoSank: {},
  runnerName: '',
  notify: { lacka: true, las: true, larm: true, agir: false, pris: false },
  update: 'ny',
  customScenes: [],
  view: { floor: 'e', mode: '3d', rz: -38, rx: 56, zoom: 0.8 },
  moln: {},
  begart: {},
};

const PERSISTED: (keyof AppState)[] = ['scene', 'lightScene', 'extra', 'events', 'automations', 'members', 'perms', 'onboarded', 'ownerName', 'wake', 'comfort', 'dismissed', 'notify', 'update', 'view', 'customScenes', 'snooze', 'timers', 'autoLockAt', 'local', 'place', 'region', 'schedules', 'buttons', 'tema', 'simulera', 'runner', 'runnerName', 'runnerRiktig', 'runnerSeen', 'hubSeen', 'hem', 'autoNarvaro', 'husLage', 'haMap', 'ecoSank'];

const PHOTO_KEY = 'agir.foto.v1';

/** Nytt i senare versioner läggs till hos den som redan har appen. */
const OLD_SUB: Record<string, [string, string]> = {
  a1: ['23:00 · släck, lås och sänk värmen i sovrummet', '23:00 · släck allt utom entrén, lås och slå på skalskyddet'],
  a2: ['Borta: släck allt, lås och larma', 'När du trycker Borta: lås dörren'],
  a3: ['Värm golven när elen är som billigast', 'Starta smart laddning när elen är som billigast'],
};
function migrate(a: AppState): AppState {
  // Beskrivningarna stämmer nu med vad automationerna faktiskt gör.
  a = { ...a, automations: a.automations.map((x) => (OLD_SUB[x.id]?.[0] === x.sub ? { ...x, sub: OLD_SUB[x.id][1] } : x)) };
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

/* ---------- vilken telefon kör automationerna ---------- */

/** Ett id för just den här telefonen (sparas lokalt). */
export const PHONE_ID = (() => {
  try { let v = localStorage.getItem('agir.telefon'); if (!v) { v = Math.random().toString(36).slice(2, 10); localStorage.setItem('agir.telefon', v); } return v; } catch { return 'lokal'; }
})();
let sharedHome = false;
/** Molnet säger till när telefonen är med i ett delat hushåll. */
export const setSharedHome = (on: boolean) => { sharedHome = on; };
/** Utan hushåll kör varje telefon sitt eget hem. I ett hushåll kör bara en telefon automationer, scheman och varningar. */
export const hubLever = (s: AppState = state) => s.runner === 'hub' && Date.now() - s.hubSeen < 15 * 60000;
/** Hubben kör allt så länge den lever. Har den tystnat tar telefonerna över tills den är tillbaka. */
export const runsHere = () => !sharedHome || !state.runner || state.runner === PHONE_ID;
/** Har den här telefonen riktiga enheter (Home Assistant)? Bara då är den en bra kandidat att köra hushållets automationer. */
export const riktigtHem = () => adapter.label !== 'Demo-läge · låtsasenheter';
/**
 * Vem ska köra automationerna? Ingen kör, eller den som kör har bara låtsasenheter medan den här telefonen har riktiga,
 * eller hubben har tystnat: då tar den här telefonen över (med riktiga enheter först). Annars ändras ingenting.
 */
export function valjKorare() {
  if (!sharedHome) return;
  // Barn och gäster kör aldrig hushållet (servern låter dem inte heller ta över).
  if (!fullBehorighet()) return;
  const r = state.runner;
  if (!r) { claimRunner(); return; }
  if (r === PHONE_ID) {
    // Livstecken var fjärde minut, så att de andra vet att den här telefonen fortfarande kör.
    if (Date.now() - state.runnerSeen > 4 * 60000) set({ runnerSeen: Date.now() });
    return;
  }
  if (r === 'hub') { if (!hubLever() && riktigtHem()) claimRunner(); return; }
  // Telefonen som körde har tystnat (stängd, avinstallerad): ta över.
  if (Date.now() - state.runnerSeen > 10 * 60000) { claimRunner(); return; }
  if (!state.runnerRiktig && riktigtHem()) claimRunner();
}
/** Låtsasenhet (demo) – visas så i appen och styr inget riktigt. */
export const isDemoDevice = (id: string) => adapter.isDemo?.(id) ?? false;

/* ---------- låset: bara låset självt (via Agir Hub eller Home Assistant) avgör om dörren är låst ----------
 * Ett riktigt lås visas aldrig som låst eller olåst för att någon bett om det. Begärt läge, bekräftat läge och
 * senast kända läge hålls isär, och när läget är osäkert säger appen det (låser…, okänt, ingen kontakt).
 * Ett tryck på dörren låser upp bara när låset bevisligen är låst – i alla andra lägen låser det. */

/** Ett lås (eller en enhet kopplad till ett lås i Home Assistant). */
const arLas = (id: string, s: AppState = state) => placement(id, s)?.kind === 'lock' || (s.haMap[id] ?? '').startsWith('lock.');
/** Ett riktigt lås (kopplat till Home Assistant). */
export const riktigtLas = (id: string, s: AppState = state) => id in s.haMap && arLas(id, s);
/** Riktig enhet i hushållet som den här telefonen inte når själv: läget kommer bara från molnet (hubben eller telefonen som kör). */
export const fjarrEnhet = (id: string, s: AppState = state) => !!grind && id in s.haMap && (adapter.isDemo?.(id) ?? true);
/** Så länge väntar appen på att låset bekräftar innan den visar det senast bekräftade läget igen. */
const VANTA_MS = 90000;
export type LasLage = 'last' | 'olast' | 'laser' | 'laserUpp' | 'okant' | 'offline';
/** Når någon låset just nu? Annars är läget som visas bara det senast kända. */
function utomRackhall(id: string, s: AppState) {
  if (!fjarrEnhet(id, s)) return !s.online;
  if (s.moln[id]?.online === false) return true;
  const r = s.runner;
  if (!r || r === PHONE_ID) return true; // ingen som når låset kör hushållet
  if (r === 'hub') return !hubLever(s);
  return Date.now() - s.runnerSeen > 10 * 60000;
}
/** Låsets läge som det ska visas: aldrig gissat. senast = senast kända läge (true = låst), null om inget är känt. */
export function lasLage(id: string, s: AppState = state): { lage: LasLage; senast: boolean | null } {
  const d = s.devices[id];
  const senast = typeof d?.on === 'boolean' ? d.on : null;
  if (senast === null) return { lage: 'okant', senast };
  if (!riktigtLas(id, s)) return { lage: senast ? 'last' : 'olast', senast };
  const fjarr = fjarrEnhet(id, s);
  const m = fjarr ? s.moln[id] : undefined;
  if (fjarr && !m) return { lage: 'okant', senast };
  if (utomRackhall(id, s)) return { lage: 'offline', senast };
  const nu = Date.now(), b = s.begart[id];
  const vill = b && nu - b.at < VANTA_MS ? b.on
    : typeof m?.requested?.on === 'boolean' && nu - m.requestedAt < VANTA_MS ? m.requested.on : undefined;
  if (vill !== undefined && vill !== senast) return { lage: vill ? 'laser' : 'laserUpp', senast };
  // Inte från låset (hubben) och inte från telefonen som kör hushållet: bara senast kända, inte bekräftat.
  if (m && !m.confirmed && m.source !== 'client') return { lage: 'okant', senast };
  return { lage: senast ? 'last' : 'olast', senast };
}
const LAS_STATUS: Record<LasLage, string> = { last: 'Låst', olast: 'Olåst', laser: 'Låser…', laserUpp: 'Låser upp…', okant: 'Okänt läge', offline: 'Ingen kontakt' };
/** Text och knappläge för dörren, från det auktoritativa läget. */
export function lasVisning(id: string, s: AppState = state) {
  const { lage, senast } = lasLage(id, s);
  const tidigare = senast === null ? '' : ` (senast ${senast ? 'låst' : 'olåst'})`;
  const etikett = lage === 'last' ? 'Ytterdörren är låst. Tryck för att låsa upp'
    : lage === 'olast' ? 'Ytterdörren är olåst. Tryck för att låsa'
    : lage === 'laser' ? 'Ytterdörren låses. Väntar på att låset bekräftar'
    : lage === 'laserUpp' ? 'Ytterdörren låses upp. Väntar på att låset bekräftar. Tryck för att låsa'
    : lage === 'offline' ? `Ingen kontakt med ytterdörren${tidigare}. Tryck för att låsa`
    : 'Ytterdörrens läge är inte bekräftat. Tryck för att låsa';
  const atgard = lage === 'last' ? 'Lås upp' : lage === 'laser' ? 'Låser…' : 'Lås';
  return { lage, senast, status: LAS_STATUS[lage], etikett, atgard, last: lage === 'last', varn: lage !== 'last' && lage !== 'laser' };
}
/** Ett tryck på dörren: lås upp bara om låset bevisligen är låst – annars lås (det är alltid säkert). */
export function tryckLas(id: string) {
  const { lage } = lasLage(id);
  if (lage === 'last') { setDevice(id, { on: false }); return; }
  if (lage === 'laser') { toast('Dörren håller på att låsas.'); return; }
  setDevice(id, { on: true });
}
const LAS_NEJ: Partial<Record<LasLage, string>> = {
  olast: 'Ytterdörren är redan olåst.',
  laserUpp: 'Ytterdörren håller redan på att låsas upp.',
  laser: 'Ytterdörren håller på att låsas. Vänta tills låset har svarat.',
  okant: 'Låsets läge är inte bekräftat just nu. Försök igen om en stund.',
  offline: 'Ingen kontakt med låset just nu. Försök igen när Agir Hub är igång.',
};
const begarTimers = new Map<string, number>();
/** Ett lås har ombetts att låsa (on) eller låsa upp: visa att appen väntar, tills låset självt rapporterat. */
function begar(id: string, on: boolean) {
  if (state.devices[id]?.on === on) { slappBegaran(id); return; }
  const at = Date.now();
  set((s) => ({ begart: { ...s.begart, [id]: { on, at } } }));
  window.clearTimeout(begarTimers.get(id));
  begarTimers.set(id, window.setTimeout(() => {
    if (state.begart[id]?.at !== at) return;
    slappBegaran(id);
    if (state.devices[id]?.on !== on) toast(`${placement(id)?.name ?? 'Låset'} har inte bekräftat. Det som visas är det senast bekräftade läget.`);
  }, VANTA_MS));
}
/** Servern tog emot kommandot: kom ihåg vilket, så att ett misslyckande kan visas direkt. */
export function begaranKommando(id: string, kommandoId?: number) {
  if (kommandoId && state.begart[id]) set((s) => ({ begart: { ...s.begart, [id]: { ...s.begart[id], kommandoId } } }));
}
/** Väntar inte längre (låset svarade, kommandot nekades eller misslyckades). */
export function slappBegaran(id: string) {
  window.clearTimeout(begarTimers.get(id));
  begarTimers.delete(id);
  if (id in state.begart) set((s) => { const b = { ...s.begart }; delete b[id]; return { begart: b }; });
}
/** Har låset nu rapporterat det som begärdes? */
function stamBegaran(id: string) {
  const b = state.begart[id];
  if (b && state.devices[id]?.on === b.on) slappBegaran(id);
}
/* ---------- behörigheter (från household_members.perms i molnet) ---------- */

type Perms = Partial<Record<PermKey, boolean>>;
// Senast kända roll sparas, så att en begränsad medlem inte har fulla rättigheter medan appen startar eller är offline.
let me: { role: string; perms: Perms } | null = (() => { try { return JSON.parse(localStorage.getItem('agir.mig') ?? 'null'); } catch { return null; } })();
/** Molnet säger vilken roll och vilka behörigheter den inloggade har i hushållet. null = inget hushåll. */
export const setMe = (m: typeof me) => {
  me = m;
  try { if (m) localStorage.setItem('agir.mig', JSON.stringify(m)); else localStorage.removeItem('agir.mig'); } catch { /* ingen lagring */ }
  subs.forEach((f) => f());
};
/** Vuxna och ägaren får skapa och köra automationer för hand. Barn och gäster får inte (de skulle kunna gå runt sina behörigheter). */
export const fullBehorighet = () => !me || me.role === 'agare' || me.role === 'vuxen';
export const getMe = () => me;
let system = 0;
/** Kör något som Agir (automation, schema, timer) – då gäller inte den inloggades behörigheter. */
export function asSystem<T>(f: () => T): T { system++; try { return f(); } finally { system--; } }

/* ---------- servern bestämmer (Release 1) ----------
 * I ett hushåll avgör servern om något får göras – appens egna kontroller ovan är bara för att visa rätt knappar.
 * Upplåsning och avlarmning kräver dessutom en bekräftelse som servern ger ut och som bara gäller en gång,
 * för den här personen, den här enheten och den här åtgärden, i 60 sekunder.
 * Kanalen talar om varifrån det kommer: väggskärmen och röst får aldrig låsa upp eller larma av,
 * automationer får aldrig göra det, och Agir måste ha en egen bekräftelse. */
export type Kanal = 'app' | 'ai' | 'wall' | 'voice' | 'automation' | 'presence';
export interface GrindSvar { ok: boolean; fel?: string; orsak?: string; status?: string; kommandoId?: number; utforHar?: boolean }
export interface Grind {
  /** Kritiskt kommando: hämtar bekräftelse (om kanalen får) och skickar kommandot. utforHar: den här telefonen ska utföra det. */
  kritiskt(id: string, patch: Partial<DeviceState>, kanal: Kanal, lokalt: boolean): Promise<GrindSvar>;
  larm(mode: AlarmMode, kanal: Kanal, bekrafta: boolean): Promise<GrindSvar>;
  klar(kommandoId: number, ok: boolean, fel?: string): void;
  /** Hämtar hushållets senaste läge för några enheter (det auktoritativa, före en bekräftelse). */
  uppdatera(ids: string[]): Promise<void>;
}
let grind: Grind | null = null;
/** Molnet kopplar in servern när telefonen är med i ett hushåll. */
export const setGrind = (g: Grind | null) => { grind = g; };
/** Går kritiska åtgärder via servern (telefonen är med i ett hushåll)? Då kommer svaret strax, inte direkt. */
export const serverStyr = () => !!grind;
let kanalNu: Kanal | null = null;
let bekraftadNu = false;
/** Kör något från en viss kanal. bekraftad: personen har redan sagt ja (Agirs egen fråga). */
export function medKanal<T>(k: Kanal, f: () => T, bekraftad = false): T {
  const pk = kanalNu, pb = bekraftadNu;
  kanalNu = k; bekraftadNu = bekraftad;
  try { return f(); } finally { kanalNu = pk; bekraftadNu = pb; }
}
let vagg = false;
/** Väggskärmen är öppen: allt som görs därifrån räknas som väggen. */
export const setVaggLage = (on: boolean) => { vagg = on; };
export const aktuellKanal = (): Kanal => kanalNu ?? (system ? 'automation' : vagg ? 'wall' : 'app');
/** Låser upp dörren (även en enhet som är kopplad till ett lås i Home Assistant)? */
const arUpplasning = (id: string, patch: Partial<DeviceState>) =>
  patch.on === false && (placement(id)?.kind === 'lock' || (state.haMap[id] ?? '').startsWith('lock.'));
/** Godkänt av servern just nu – setDevice/setAlarm ska då göra det på riktigt utan att fråga servern igen. */
let godkant: { lokal: boolean; kommandoId?: number } | null = null;
let larmGodkant = false;
const SERVER_NEJ: Record<string, string> = {
  no_permission: 'Du har inte behörighet att göra det. Ägaren kan ändra det under Behörigheter.',
  channel_not_allowed: 'Det går inte härifrån. Lås upp och larma av i appen i din telefon.',
  automation_not_allowed: 'En automation får aldrig låsa upp eller stänga av larmet.',
  alarm_armed: 'Larmet är på. Du behöver behörighet för larmet för att låsa upp.',
  not_member: 'Du är inte med i hushållet längre. Be ägaren om en ny inbjudan.',
  presence_not_verified: 'Ingen som får stänga av larmet är hemma, så larmet är kvar på.',
  confirmation_invalid: 'Bekräftelsen hann gå ut. Försök igen.',
  too_many_commands: 'För många kommandon på kort tid. Vänta en stund.',
  offline: 'Kunde inte nå Agir. Försök igen när du har nät.',
};
/** Servern sa nej: säg varför (också till Agir-chatten). */
export function serverNej(r: GrindSvar) {
  nekad = SERVER_NEJ[r.orsak ?? ''] ?? SERVER_NEJ[(r.fel ?? '').toLowerCase()] ?? 'Det gick inte. Försök igen.';
  toast(nekad);
}
/** Den som kör hushållet utför ett kommando som servern redan godkänt (och som den här telefonen tagit). */
export function utforGodkant(id: string, patch: Partial<DeviceState>, kommandoId: number) {
  godkant = { lokal: true, kommandoId };
  try { asSystem(() => setDevice(id, patch, true)); } finally { godkant = null; }
}
async function kritiskEnhet(id: string, patch: Partial<DeviceState>, k: Kanal, bekraftad: boolean) {
  const namn = placement(id)?.name ?? 'dörren';
  // Ett riktigt lås låses bara upp om det bevisligen är låst nu – det senaste läget hämtas före och efter frågan,
  // så att ett gammalt eller gissat läge aldrig leder till en upplåsning man inte menade.
  const lastNu = async () => {
    if (!riktigtLas(id)) return true;
    if (fjarrEnhet(id)) await grind?.uppdatera([id]);
    const { lage } = lasLage(id);
    if (lage === 'last') return true;
    toast(LAS_NEJ[lage] ?? 'Det gick inte. Försök igen.');
    return false;
  };
  if (!(await lastNu())) return;
  // Väggen, röst och automationer får aldrig – servern säger nej och vi säger varför, utan att fråga först.
  const fragas = !bekraftad && (k === 'app' || k === 'ai');
  if (fragas && !(await fraga(`Lås upp ${namn.toLowerCase()}?`, 'Dörren låses automatiskt igen om två minuter.', 'Lås upp'))) return;
  if (fragas && !(await lastNu())) return;
  // Når den här telefonen låset själv (Home Assistant) utför den det; annars gör hubben eller telefonen som kör det.
  const lokalt = !(adapter.isDemo?.(id) ?? true) || !(id in state.haMap);
  const r = await grind!.kritiskt(id, patch, k, lokalt);
  if (!r.ok) { serverNej(r); return; }
  godkant = { lokal: lokalt && r.utforHar !== false, kommandoId: r.utforHar ? r.kommandoId : undefined };
  try { setDevice(id, patch, k !== 'app'); } finally { godkant = null; }
  begaranKommando(id, r.kommandoId);
}
async function larmViaServer(mode: AlarmMode, log: boolean, k: Kanal, bekraftad: boolean) {
  const avlarma = mode === 'off' && state.alarm !== 'off';
  if (avlarma && !bekraftad && (k === 'app' || k === 'ai') && !(await fraga('Stänga av larmet?', 'Huset är larmat. Bekräfta att du vill stänga av det.', 'Larma av'))) return;
  const r = await grind!.larm(mode, k, avlarma && k !== 'presence');
  if (!r.ok) { serverNej(r); return; }
  larmGodkant = true;
  try { setAlarm(mode, log); } finally { larmGodkant = false; }
}
export const PERM_LABEL: Record<PermKey, string> = { ljus: 'styra ljuset', varme: 'ändra värmen', las: 'låsa upp dörren', larm: 'ändra larmet', kamera: 'se kamerorna', ladd: 'styra laddboxen' };
/** Får den inloggade göra det här? Utan hushåll och för ägaren: ja. */
/** Kamerabevakningen (live-bild, larmcentral, väktare) är ett abonnemang. Avslutat: kamerorna stängs av för alla i hushållet. */
let kameraAv = (() => { try { return localStorage.getItem('agir.kameraav') === '1'; } catch { return false; } })();
export const kameraAktiv = () => !kameraAv;
export const setKameraAktiv = (aktiv: boolean) => {
  if (kameraAv === !aktiv) return;
  kameraAv = !aktiv;
  try { localStorage.setItem('agir.kameraav', kameraAv ? '1' : '0'); } catch { /* ingen lagring */ }
  subs.forEach((f) => f());
};
/** Varför kamerorna inte går att se, i klartext. */
export const kameraNejText = () => (kameraAv
  ? 'Kamerabevakningen är avslutad. Kontakta Agir för att starta den igen.'
  : 'Du har inte behörighet att se kamerorna. Ägaren kan ändra det under Behörigheter.');
export function can(key: PermKey) {
  if (key === 'kamera' && kameraAv && !system) return false;
  if (system || !me || me.role === 'agare') return true;
  return me.perms[key] !== false;
}
let nekad: string | null = null;
/** Senaste nekade åtgärden (för Agir-chatten), töms när den läses. */
export const taNekad = () => { const n = nekad; nekad = null; return n; };
function nej(key: PermKey) { nekad = `Du har inte behörighet att ${PERM_LABEL[key]}. Ägaren kan ändra det under Behörigheter.`; toast(nekad); return false; }
function tillats(id: string, patch: Partial<DeviceState>) {
  const p = placement(id);
  if (!p) return true;
  const key: PermKey | null = isLightLike(p) ? 'ljus' : p.kind === 'heat' ? 'varme' : p.kind === 'charger' ? 'ladd' : p.kind === 'lock' && patch.on === false ? 'las' : null;
  return !key || can(key) || nej(key);
}

export const claimRunner = () => set({ runner: PHONE_ID, runnerName: state.ownerName || 'Den här telefonen', runnerRiktig: riktigtHem(), runnerSeen: Date.now() });

/* ---------- enhetskälla ---------- */

const adapter = createAdapter((id) => placement(id)?.kind);

export async function boot() {
  adapter.subscribe((e) => asSystem(() => {
    if (e.type === 'device') {
      const before = state.devices[e.id];
      // Timern finns bara i appen – behåll den när enheten skickar sitt nya läge.
      set((s) => ({ devices: { ...s.devices, [e.id]: { ...e.state, ...s.local[e.id], ...(s.timers[e.id] ? { timerUntil: s.timers[e.id] } : {}) } } }));
      stamBegaran(e.id);
      // Ändrad vid enheten (strömbrytare, Home Assistant): visa en kort puls.
      if (e.source === 'device' && before && (before.on !== e.state.on || before.value !== e.state.value)) pulsa(e.id);
      // Riktiga enheter rapporterar alla telefoner som ser dem; låtsasenheternas egna händelser bara den som kör.
      if (!(adapter.isDemo?.(e.id) ?? true) || runsHere()) tillMolnet(e.id, 'enhet');
      // En riktig knapp trycktes: gör det som är kopplat till den (en gång, av den som kör hushållet).
      if (placement(e.id)?.kind === 'button' && e.state.lastPress && before?.lastPress && e.state.lastPress !== before.lastPress && runsHere()) pressButtonAs(e.id, e.state.press ?? 'single');
      if (e.state.lastMotion && e.state.lastMotion !== before?.lastMotion) onMotion(e.id, adapter.isDemo?.(e.id) ?? false);
      // Låstes dörren upp utanför appen (nyckel, knappsats, Home Assistant) låser Agir ändå igen efter två minuter.
      if (e.source === 'device' && placement(e.id)?.kind === 'lock' && before?.on && !e.state.on && !state.autoLockAt && runsHere()) {
        logEvent('sak', 'Ytterdörren låstes upp', 'Vid dörren.');
        scheduleAutoLock(e.id, Date.now() + 120000);
      }
      if (placement(e.id)?.kind === 'window' && !!before && before.on !== e.state.on) onWindow(e.id, !e.state.on);
      if (e.state.alert && !before?.alert && placement(e.id)?.kind === 'leak' && runsHere()) {
        trigger('leak');
        const r = roomById(placement(e.id)!.room)?.name ?? '';
        logEvent('sak', 'Vattenläcka', `${r} · läckagevakten larmar.`);
        notify('lacka', `Vattenläcka i ${r.toLowerCase()}`, 'Läckagevakten larmar. Öppna appen för att stänga av vattnet.', '/sakerhet');
      }
    }
    else if (e.type === 'alarm') set({ alarm: e.mode });
    else if (e.type === 'connection') set({ online: e.online });
  }));
  // Hushållets Agir Hub behöver veta vilka enheter som är kopplade till Home Assistant.
  const ha = loadHAConfig();
  if (ha && !Object.keys(state.haMap).length && Object.keys(ha.map).length) set({ haMap: ha.map });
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
    // Bara Home Assistant och den svarade inte: försök igen tills den gör det.
    const igen = (ms: number) => window.setTimeout(async () => {
      try {
        const snap = await adapter.connect();
        set((s) => ({ online: true, devices: { ...s.devices, ...snap.devices }, alarm: snap.alarm }));
        resumeTimers();
      } catch { igen(Math.min(120000, ms * 2)); }
    }, ms);
    igen(5000);
  }
}

/* ---------- placeringar ---------- */

export const allPlacements = (s: AppState = state) => [...PLACEMENTS, ...s.extra];
export const placement = (id: string, s: AppState = state) => allPlacements(s).find((p) => p.id === id);

/* ---------- åtgärder ---------- */

/* ---------- vad som görs med enheterna (för vanor, sparas i telefonen) ---------- */

const HISTORIK_KEY = 'agir.historik.v1';
export function lokalHistorik(): Handling[] { try { return JSON.parse(localStorage.getItem(HISTORIK_KEY) ?? '[]'); } catch { return []; } }
function sparaHandling(id: string, patch: Partial<DeviceState>) {
  if (patch.on === undefined && patch.value === undefined) return;
  try {
    const h = lokalHistorik();
    h.push({ device_id: id, on: patch.on ?? null, value: patch.value ?? null, at: Date.now() });
    localStorage.setItem(HISTORIK_KEY, JSON.stringify(h.slice(-1500)));
  } catch { /* fullt */ }
}

/* ---------- realtid: molnet kopplar in sig här ---------- */

type Kalla = 'app' | 'enhet';
let enhetSink: ((id: string, st: DeviceState, kalla: Kalla) => void) | null = null;
let kommandoSink: ((id: string, patch: Partial<DeviceState>) => boolean) | null = null;
let historikSink: ((id: string, patch: Partial<DeviceState>) => void) | null = null;
/** Molnet får veta varje ändring av en enhet (för att visa den i hushållets andra telefoner). */
export const setEnhetSink = (f: typeof enhetSink) => { enhetSink = f; };
/** Molnet kan ta hand om en ändring av en riktig enhet som den här telefonen inte själv når (returnerar true då). */
export const setKommandoSink = (f: typeof kommandoSink) => { kommandoSink = f; };
/** Det medlemmen själv gör med enheterna – underlag för att Agir ska lära sig vanor. */
export const setHistorikSink = (f: typeof historikSink) => { historikSink = f; };
let tarEmot = false;
/**
 * En annan telefon (eller hubben) ändrade en enhet: visa det här, utan att skicka tillbaka det.
 * meta: molnets rad. En rad som är äldre än den appen redan visar (försenad, dubblerad eller i fel ordning) ignoreras.
 * st = null: bara metadata (t.ex. ett nytt begärt läge), inget nytt läge från enheten. Returnerar false om raden var för gammal.
 */
export function applyRemoteDevice(id: string, st: DeviceState | null, meta?: MolnLage) {
  if (meta) {
    const cur = state.moln[id];
    if (cur && meta.version < cur.version) return false;
    set((s) => ({ moln: { ...s.moln, [id]: meta } }));
    // Kommandot vi väntar på misslyckades, nekades eller hann gå ut: sluta vänta och säg det.
    const b = state.begart[id];
    if (b?.kommandoId && meta.lastCommandId === b.kommandoId && !meta.requested && meta.lastError) {
      slappBegaran(id);
      toast(`${placement(id)?.name ?? 'Enheten'} gjorde inte det du bad om. Försök igen.`);
    } else if (b?.kommandoId && meta.lastCommandId && meta.lastCommandId > b.kommandoId) {
      // Någon (en annan telefon, Agir) har bett om något nyare: det är det som gäller nu, inte vår äldre begäran.
      slappBegaran(id);
    }
  }
  if (!st || !Object.keys(st).length) return true;
  tarEmot = true;
  try {
    const fore = state.devices[id];
    set((s) => ({ devices: { ...s.devices, [id]: { ...s.devices[id], ...st, ...(s.timers[id] ? { timerUntil: s.timers[id] } : {}) } } }));
    if (fore && (fore.on !== st.on || fore.value !== st.value)) pulsa(id);
    // Låtsasenheter i den här telefonen får samma läge, så att de inte glider isär.
    if (adapter.isDemo?.(id)) adapter.applyQuiet?.(id, state.devices[id]);
  } finally { tarEmot = false; }
  stamBegaran(id);
  return true;
}
/** Markerar att enheten ändrades någon annanstans; markeringen försvinner av sig själv efter några sekunder. */
function pulsa(id: string) {
  const nu = Date.now();
  set((s) => ({ puls: { ...Object.fromEntries(Object.entries(s.puls).filter(([, t]) => nu - t < 4000)), [id]: nu } }));
  window.setTimeout(() => set((s) => (s.puls[id] === nu ? { puls: Object.fromEntries(Object.entries(s.puls).filter(([k]) => k !== id)) } : {})), 2600);
}
const tillMolnet = (id: string, kalla: Kalla) => { if (!tarEmot && state.devices[id]) enhetSink?.(id, state.devices[id], kalla); };

function optimistic(patches: Record<string, Partial<DeviceState>>) {
  const vanta: [string, boolean][] = [];
  set((s) => {
    const devices = { ...s.devices };
    for (const [id, p0] of Object.entries(patches)) {
      let p = p0;
      // Ett riktigt lås visas aldrig som låst eller olåst förrän låset självt har sagt det: appen visar att den väntar.
      if (riktigtLas(id, s) && typeof p.on === 'boolean') {
        vanta.push([id, p.on]);
        const { on: _o, ...rest } = p;
        void _o;
        p = rest;
      }
      if (devices[id] && Object.keys(p).length) devices[id] = { ...devices[id], ...p, changedAt: Date.now() };
    }
    return { devices };
  });
  for (const id of Object.keys(patches)) if (!vanta.some(([v]) => v === id)) tillMolnet(id, 'app');
  for (const [id, on] of vanta) begar(id, on);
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
    // Ett lås som den här telefonen inte når låses igen av hubben eller telefonen som kör – inte härifrån.
    if (fjarrEnhet(id)) return;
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
  // Godkänt av servern: kommandot finns redan där. Utför det här bara om den här telefonen tog det.
  const g = godkant;
  if (g) {
    if (!g.lokal) return;
    adapter.setDevice(id, patch).then(() => { if (g.kommandoId) grind?.klar(g.kommandoId, true); }).catch(() => {
      if (g.kommandoId) grind?.klar(g.kommandoId, false, 'unavailable');
      slappBegaran(id);
      if (prev) set((s) => ({ devices: { ...s.devices, [id]: prev } }));
      toast(`${placement(id)?.name ?? 'Enheten'} svarar inte. Försök igen om en stund.`);
    });
    return;
  }
  // Riktig enhet i hushållet som den här telefonen inte når: Agir Hub eller telefonen med Home Assistant utför det.
  if (kommandoSink?.(id, patch)) return;
  adapter.setDevice(id, patch).catch(() => {
    slappBegaran(id);
    if (prev) set((s) => ({ devices: { ...s.devices, [id]: prev } }));
    toast(`${placement(id)?.name ?? 'Enheten'} svarar inte. Försök igen om en stund.`);
  });
}

/* Rörelsevakten: tänder rummet när någon kommer in och det är mörkt, släcker när det blivit tomt. */
const motionOff = new Map<string, number>();
const motionLit = new Map<string, string[]>();
const larmSent = new Map<string, number>();
/** Larmar högst en gång per rum och tio minuter, så att en person som går runt inte ger hundra notiser. */
function larma(room: string, vad: string) {
  if (!runsHere()) return;
  const r = roomById(room)?.name ?? '';
  if (Date.now() - (larmSent.get(room) ?? 0) < 10 * 60000) return;
  larmSent.set(room, Date.now());
  logEvent('sak', 'Larmet går', `${vad} i ${r.toLowerCase()} medan huset är larmat.`);
  void notify('larm', 'Larmet går', `${vad} i ${r.toLowerCase()} medan huset är larmat.`, '/sakerhet');
}
function onMotion(id: string, demo = false) {
  const p = placement(id);
  const d = state.devices[id];
  // Låtsassensorer larmar aldrig – annars kommer falsklarm till hela hushållet.
  if (p?.kind === 'motion' && state.alarm === 'full' && !demo) larma(p.room, 'Rörelse');
  if (!p || p.kind !== 'motion' || !d?.on || !runsHere()) return;
  const hour = new Date().getHours();
  const dark = hour >= 16 || hour < 8 || (d.lux ?? 100) < 20;
  // En låtsassensor får bara tända låtsaslampor.
  const lamps = allPlacements().filter((x) => x.room === p.room && isLightLike(x) && (!demo || (adapter.isDemo?.(x.id) ?? true)));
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
    asSystem(() => setMany(Object.fromEntries(lit.map((l) => [l, { on: false }]))));
    motionLit.delete(p.room);
  }, Math.max(1, d.value) * 60000));
}

/* Påminnelser om fönster, valda i fönstrets ark. Gäller medan appen är öppen i den här telefonen. */
const fonsterVakt = new Set<string>();
/** En påminnelse man själv bett om: visas alltid, oavsett notisinställningar. */
function paminn(title: string, body: string) {
  toast(`${title}. ${body}`);
  void showNotify('agir', title, body, { url: '/klimat', force: true });
}
export function paminnFonster(id: string, nar: 'om15' | 'oppnas') {
  const p = placement(id);
  if (!p) return;
  if (nar === 'oppnas') { fonsterVakt.add(id); return; }
  window.setTimeout(() => {
    if (state.devices[id] && !state.devices[id].on) paminn(`${p.name} står fortfarande öppet`, `${roomById(p.room)?.name ?? ''} · du bad mig påminna dig.`);
  }, 15 * 60000);
}

/** Fönster/dörr öppnas: larma om skalskyddet är på, och pausa värmen i rummet tills det stängs. */
const heatPaused = new Map<string, { id: string; mode: DeviceState['mode'] }[]>();
function onWindow(id: string, open: boolean) {
  const p = placement(id);
  if (!p) return;
  if (open && fonsterVakt.delete(id)) paminn(`${p.name} öppnades`, `${roomById(p.room)?.name ?? ''} · du bad mig säga till.`);
  if (open && (state.alarm === 'perimeter' || state.alarm === 'full') && !(adapter.isDemo?.(id) ?? false)) larma(p.room, `${p.name} öppnades`);
  if (!runsHere()) return;
  const heat = allPlacements().filter((x) => x.room === p.room && x.kind === 'heat');
  if (open) {
    const on = heat.filter((h) => state.devices[h.id]?.on && state.devices[h.id]?.mode !== 'off');
    if (!on.length || heatPaused.has(p.room)) return;
    heatPaused.set(p.room, on.map((h) => ({ id: h.id, mode: state.devices[h.id]?.mode })));
    setMany(Object.fromEntries(on.map((h) => [h.id, { mode: 'off' }])));
    logEvent('energi', `Värmen pausad i ${roomById(p.room)?.def ?? ''}`, `${p.name} är öppet.`, true);
  } else {
    const was = heatPaused.get(p.room);
    if (!was) return;
    heatPaused.delete(p.room);
    setMany(Object.fromEntries(was.map((h) => [h.id, { mode: h.mode ?? ('comfort' as const) }])));
    logEvent('energi', `Värmen på igen i ${roomById(p.room)?.def ?? ''}`, `${p.name} stängdes.`, true);
  }
}

const ACTION_LABEL: Record<ButtonAction, string> = { toggle: 'Tänd/släck rummet', natt: 'Godnatt', 'allt-av': 'Allt av', film: 'Film' };
export const BUTTON_ACTIONS = (Object.keys(ACTION_LABEL) as ButtonAction[]).map((id) => ({ id, label: ACTION_LABEL[id] }));

/** Vad som händer när någon trycker på en trådlös knapp. */
export function pressButton(id: string) {
  pressButtonAs(id, 'single');
}

export function setDevice(id: string, patch: Partial<DeviceState>, byAgir = false) {
  // Ändrar någon temperaturen själv gäller den – Agir återställer inte till det gamla.
  if (!byAgir && !tillats(id, patch)) return;
  // Upplåsning i ett hushåll: servern bestämmer, också för automationer och Agir.
  if (grind && !godkant && arUpplasning(id, patch)) { void kritiskEnhet(id, patch, aktuellKanal(), bekraftadNu); return; }
  if (!byAgir && patch.value !== undefined && id in state.ecoSank) set((s) => { const e = { ...s.ecoSank }; delete e[id]; return { ecoSank: e }; });
  // Släcks enheten tas timern bort; sätts en ny timer schemaläggs den.
  if (patch.on === false && state.devices[id]?.timerUntil) patch = { ...patch, timerUntil: undefined };
  const prev = state.devices[id];
  if (!byAgir && !system) { historikSink?.(id, patch); sparaHandling(id, patch); }
  optimistic({ [id]: patch });
  const { timerUntil, ...toDevice } = patch;
  if (Object.keys(toDevice).length) send(id, toDevice, prev);
  if (timerUntil) scheduleOff(id, timerUntil);
  else if (patch.on === false || ('timerUntil' in patch && !timerUntil)) clearTimer(id);
  const p = placement(id);
  // Rörelsevaktens och knapparnas inställningar finns bara i appen – spara dem här.
  if (p && (p.kind === 'motion' || p.kind === 'button' || (p.kind === 'charger' && (patch.mode !== undefined || patch.value !== undefined)))) {
    const keep: Partial<DeviceState> = {};
    if (patch.on !== undefined && p.kind !== 'charger') keep.on = patch.on;
    if (patch.value !== undefined) keep.value = patch.value;
    if (patch.mode !== undefined) keep.mode = patch.mode;
    set((s) => ({ local: { ...s.local, [id]: { ...s.local[id], ...keep } } }));
  }
  if (p?.kind === 'lock' && patch.on !== undefined && fjarrEnhet(id)) {
    // Hubben (eller telefonen som kör) loggar när låset faktiskt ändrats och låser igen efter två minuter.
    if (!patch.on) trigger('door');
  } else if (p?.kind === 'lock' && patch.on !== undefined) {
    logEvent('sak', patch.on ? 'Ytterdörren låstes' : 'Ytterdörren låstes upp', 'Från appen.');
    if (!patch.on) trigger('door');
    // Agir låser igen efter två minuter, som appen lovar – även om appen startas om.
    if (!patch.on) scheduleAutoLock(id, Date.now() + 120000);
    else { window.clearTimeout(autoLock); set({ autoLockAt: null }); }
  }
  if (p?.kind === 'leak' && patch.on === false) logEvent('sak', 'Vattnet stängdes av', `${roomById(p.room)?.name} · från appen.`);
}

export function setMany(patches: Record<string, Partial<DeviceState>>) {
  patches = Object.fromEntries(Object.entries(patches).filter(([id, p]) => tillats(id, p)));
  if (grind) {
    const k = aktuellKanal();
    for (const [id, p] of Object.entries(patches)) if (arUpplasning(id, p)) { delete patches[id]; void kritiskEnhet(id, p, k, bekraftadNu); }
  }
  if (!Object.keys(patches).length) return;
  // En scen som släcker något tar också bort dess gamla timer.
  for (const [id, p] of Object.entries(patches)) if (p.on === false || p.on === true) clearTimer(id);
  patches = Object.fromEntries(Object.entries(patches).map(([id, p]) => [id, p.on !== undefined ? { ...p, timerUntil: undefined } : p]));
  optimistic(patches);
  const har = Object.fromEntries(Object.entries(patches).filter(([id, p]) => !kommandoSink?.(id, p)));
  if (Object.keys(har).length) adapter.setMany(har).catch(() => toast('Några enheter svarade inte. Försök igen om en stund.'));
  if (!system) for (const [id, p] of Object.entries(patches)) { historikSink?.(id, p); sparaHandling(id, p); }
}

export function applyScene(sc: Scene, kind: 'home' | 'light' = 'home') {
  const others = sc.offOthers
    ? Object.fromEntries(allPlacements().filter((p) => isLightLike(p) && !(p.id in sc.patches)).map((p) => [p.id, { on: false }]))
    : {};
  setMany({ ...others, ...sc.patches });
  if (sc.alarm) setAlarm(sc.alarm, false);
  if (sc.eco) allPlacements().filter((p) => p.kind === 'heat').forEach((p) => setDevice(p.id, { mode: 'eco' }));
  if (sc.simulera !== undefined) setSimulera(sc.simulera);
  if (kind === 'home') set({ scene: sc.id });
  else set({ lightScene: sc.id });
  if (sc.id === 'hemma') trigger('home');
  if (sc.id === 'borta' || sc.id === 'semester') trigger('leave');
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

/** Larmläget ändrades i en annan telefon: se till att larmet (t.ex. i Home Assistant) får samma läge. */
export function syncAlarmToDevices(mode: AlarmMode) {
  adapter.setAlarm(mode).catch(() => {});
  if (mode === 'off') larmSent.clear();
}

export function setAlarm(mode: AlarmMode, log = true) {
  if (!can('larm')) { nej('larm'); return; }
  // I ett hushåll ändras larmet bara av servern (set_alarm_mode); avlarmning kräver bekräftelse.
  if (grind && !larmGodkant) { void larmViaServer(mode, log, aktuellKanal(), bekraftadNu); return; }
  if (mode === 'off') larmSent.clear();
  set({ alarm: mode });
  adapter.setAlarm(mode).catch(() => toast('Larmet svarar inte. Försök igen om en stund.'));
  if (log) logEvent('sak', ALARM_MODES.find((m) => m.id === mode)!.label, mode === 'off' ? 'Larmet stängdes av.' : 'Larmet slogs på.');
}

export function addDevice(kind: DeviceKind, room: string, name: string, product?: string, variant?: string) {
  const rm = roomById(room) ?? ROOMS[0];
  room = rm.id;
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
  logEvent('agir', `${name} tillagd`, `${rm.name} · demoenhet.`);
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
export function addAutomation(name: string, sub: string, when?: string, dos?: string[], days?: number[]) {
  set((s) => ({ automations: [{ id: `a${Date.now().toString(36)}`, name, sub, on: true, when, dos, ...(days ? { days } : {}) }, ...s.automations] }));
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
    default:
      // Tänd en viss enhet (från ett vaneförslag): "on:<id>", med ljusstyrka "on:<id>:<procent>".
      if (d.startsWith('on:')) { const [, id, v] = d.split(':'); const p = P.find((x) => x.id === id); if (p) setDevice(id, { on: true, ...(v && isLightLike(p) ? { value: Number(v) } : {}) }); return; }
      break;
    case 'hall': { const l = P.find((p) => p.room === 'entre' && isLightLike(p)); if (l) setDevice(l.id, { on: true, value: 60 }); return; }
    case 'ute': P.filter((p) => p.room === 'altan' && (p.kind === 'relay' || isLightLike(p))).forEach((p) => setDevice(p.id, { on: true })); return;
    // Höj till komforttemperaturen – inte +1° varje gång, så att det aldrig drar iväg.
    case 'varme': P.filter((p) => p.kind === 'heat').forEach((p) => { const st = state.devices[p.id]; if (st && st.value < state.comfort) setDevice(p.id, { on: true, mode: 'comfort', value: state.comfort }); }); return;
    case 'pers': P.filter((p) => p.kind === 'blind').forEach((p) => setDevice(p.id, { on: true, value: 0 })); return;
    case 'musik': { const m = first('media'); if (m) setDevice(m.id, { on: true }); return; }
    case 'las': { const l = first('lock'); if (l && !state.devices[l.id]?.on) setDevice(l.id, { on: true }); return; }
    case 'water-off': P.filter((p) => p.kind === 'leak').forEach((p) => setDevice(p.id, { on: false })); return;
    case 'wake': P.filter((p) => p.room === 'sov' && isLightLike(p)).forEach((p) => setDevice(p.id, { on: true, value: 30, tone: 'auto' })); return;
    // Billigaste timmarna: ladda bilen om den står i smart läge (själva styrningen sköts av tickEnergy).
    case 'cheap': {
      const c = first('charger'); const d = c && state.devices[c.id];
      if (c && d?.on && d.mode === 'smart' && !d.charging) setDevice(c.id, { charging: true });
      return;
    }
  }
}

export function runAutomation(a: Automation, reason = '') {
  const r = rule(a);
  if (!r || !a.on) return;
  asSystem(() => r.dos.forEach(runAction));
  set((s) => ({ automations: s.automations.map((x) => (x.id === a.id ? { ...x, lastRun: Date.now() } : x)) }));
  logEvent('agir', `Automation: ${a.name}`, reason || a.sub, true);
}

/** Kör alla aktiva automationer som har en viss händelse som "När". */
export function trigger(event: string) {
  // Dörr och läcka märker hubben (eller telefonen som kör) själv – annars körs de en gång per telefon.
  if ((event === 'door' || event === 'leak') && !runsHere()) return;
  state.automations.filter((a) => a.on && rule(a)?.when === event).forEach((a) => runAutomation(a));
}

/* ---------- hemma/borta automatiskt ---------- */

/** Molnet säger vem som är hemma. */
export const setNarvaro = (n: Narvaro[]) => set({ narvaro: n });
export const setVaneForslag = (v: VaneForslag[]) => set({ vaneForslag: v });
function tickNarvaro() {
  const lage = husLage(state.narvaro);
  if (lage === 'okant' || lage === state.husLage) return;
  const forra = state.husLage;
  set({ husLage: lage });
  // Första gången vi vet läget: agera inte, bara kom ihåg det.
  if (forra === null || forra === 'okant' || !state.autoNarvaro) return;
  if (lage === 'borta') {
    const sc = sceneById('borta');
    asSystem(() => { if (sc) applyScene(sc); trigger('leave'); });
    logEvent('agir', 'Alla har gått', 'Agir släckte, låste och larmade.', true);
  } else {
    const vem = state.narvaro.filter((r) => r.hemma).map((r) => r.namn).join(' och ') || 'Någon';
    const sc = sceneById('hemma');
    asSystem(() => { if (sc) medKanal('presence', () => applyScene(sc)); trigger('home'); });
    logEvent('agir', `${vem} kom hem`, 'Agir avlarmade och tände där ni brukar vara.', true);
  }
}

/* ---------- proaktiva varningar ---------- */

const varnadAt = new Map<string, number>();
function tickVarningar() {
  // Med riktiga enheter varnar bara de; i ett rent demohem visas varningarna bara i den här telefonen.
  const riktiga = riktigtHem();
  const P = allPlacements().filter((p) => !riktiga || !isDemoDevice(p.id));
  const lista = varningar({ placements: P, devices: state.devices, ute: state.outdoor, hus: husLage(state.narvaro), nu: Date.now() });
  for (const v of lista) {
    if (Date.now() - (varnadAt.get(v.key) ?? 0) < 6 * 3600000) continue;
    varnadAt.set(v.key, Date.now());
    logEvent(v.kind === 'larm' || v.kind === 'las' ? 'sak' : 'agir', v.title, v.body, true);
    // Bara det viktiga blir en notis (larm, olåst, frost); tips som öppet fönster syns i appen.
    if (v.kind !== 'agir') void notify(v.kind, v.title, v.body, v.url, !riktiga);
  }
}

/* ---------- Agirs förslag som notis: högst ett om dagen, kl 17–21 ---------- */

function tickForslag(now: Date) {
  const dag = now.toDateString();
  if (!state.notify.agir || now.getHours() < 17 || now.getHours() >= 21) return;
  try { if (localStorage.getItem('agir.forslag.dag') === dag) return; localStorage.setItem('agir.forslag.dag', dag); } catch { return; }
  const i = forslagKalla?.(state);
  // Bara riktiga förslag med en åtgärd – inte den lugna dagsrapporten.
  if (i?.action && !i.urgent) void notify('agir', 'Agir föreslår', i.text, '/');
}
let forslagKalla: ((s: AppState) => { text: string; action?: unknown; urgent?: boolean }) | null = null;
/** Agirs förslagsmotor registrerar sig här (undviker en cirkulär import). */
export const setForslagKalla = (f: typeof forslagKalla) => { forslagKalla = f; };

/* ---------- energi: laddning och värme efter elpriset ---------- */

// null = precis startad: "Billig el" ska inte köras bara för att appen öppnades mitt i en billig period.
let wasCheap: boolean | null = null;
let prisNotisDag = '';
/** Dyrt = bland dygnets 25 % dyraste timmar och över 1 kr/kWh. */
export function dyrNu() {
  const { today } = priceHours();
  const now = today[new Date().getHours()];
  const sorted = [...today].sort((a, b) => a - b);
  return now >= sorted[Math.floor(sorted.length * 0.75)] && now > 1;
}
/**
 * Körs varje halvminut. Smart laddning laddar under dygnets billigaste tre timmar framåt.
 * Golvvärme i Eko sänks en grad när elen är dyr och återställs efteråt.
 * Returnerar true den halvminut då det billiga fönstret börjar (för automationen "Billig el").
 */
function tickEnergy(now: Date) {
  const P = allPlacements();
  const cheapNow = cheapestWindow().when === 'nu';
  for (const c of P.filter((p) => p.kind === 'charger')) {
    const d = state.devices[c.id];
    if (!d) continue;
    const want = d.on && (d.mode === 'now' || (d.mode === 'smart' && cheapNow));
    if (!!d.charging !== want) {
      setDevice(c.id, { charging: want });
      if (d.mode === 'smart' && d.on) logEvent('energi', want ? 'Laddningen startade' : 'Laddningen pausades', want ? 'Elen är som billigast nu.' : 'Väntar på billigare el.', true);
    }
  }
  const dyr = dyrNu();
  const sank = { ...state.ecoSank };
  let changed = false;
  for (const h of P.filter((p) => p.kind === 'heat')) {
    const d = state.devices[h.id];
    if (!d) continue;
    // Har någon ändrat temperaturen sedan Agir sänkte den gäller den nya – återställ inte till det gamla.
    if (h.id in sank && Math.abs(d.value - (sank[h.id] - 1)) > 0.01) { delete sank[h.id]; changed = true; continue; }
    const lowered = h.id in sank;
    if (dyr && d.mode === 'eco' && d.on && !lowered) { sank[h.id] = d.value; changed = true; setDevice(h.id, { value: d.value - 1 }, true); }
    else if (lowered && (!dyr || d.mode !== 'eco')) { const base = sank[h.id]; delete sank[h.id]; changed = true; if (d.mode === 'eco') setDevice(h.id, { value: base }, true); }
  }
  if (changed) {
    const n = Object.keys(sank).length;
    set({ ecoSank: sank });
    logEvent('energi', n ? 'Golvvärmen sänktes 1°' : 'Golvvärmen tillbaka', n ? 'Elen är dyr just nu.' : 'Elen är billigare igen.', true);
  }
  const dag = now.toDateString();
  if (dyr && prisNotisDag !== dag) {
    prisNotisDag = dag;
    void notify('pris', 'Elen är dyr just nu', `${String(priceHours().today[now.getHours()].toFixed(2)).replace('.', ',')} kr/kWh. Tvätt och disk kan vänta till ${cheapestWindow().label}.`, '/energi');
  }
  const started = cheapNow && wasCheap === false;
  wasCheap = cheapNow;
  return started;
}

// Tidsstyrda automationer kontrolleras varje halvminut.
function tick() {
  const now = new Date();
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const sun = hm === sunTime('sunset', now);
  valjKorare();
  // I ett hushåll "lever" låtsasenheterna bara i telefonen som kör – de andra visar samma läge via molnet.
  adapter.setTicking?.(runsHere());
  if (!runsHere()) return;
  tickSchedules(now);
  tickSimulation(now);
  tickUnlocked();
  const cheap = tickEnergy(now);
  tickNarvaro();
  tickVarningar();
  tickForslag(now);
  for (const a of state.automations) {
    const r = rule(a);
    if (!r || !a.on || (a.lastRun && Date.now() - a.lastRun < 90000)) continue;
    if (a.days && !a.days.includes(now.getDay())) continue;
    if (r.when === `time:${hm}` || (r.when === 'sun' && sun) || (r.when === 'cheap' && cheap)) runAutomation(a);
  }
}
window.setInterval(() => asSystem(tick), 30000);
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
/** Sol upp/ned för hemmets ort (Stockholm om ingen ort är vald). Räknas i telefonen, så det fungerar utan nät. */
export function sunTime(kind: 'sunset' | 'sunrise', d = new Date()) {
  const lat = state.place?.lat ?? 59.33, lon = state.place?.lon ?? 18.07;
  const t = solTid(d, lat, lon, kind === 'sunrise');
  if (t) return t;
  const [h, m] = (kind === 'sunset' ? SUNSET : SUNRISE)[d.getMonth()];
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
/** NOAA:s förenklade solformel. null vid midnattssol eller polarnatt. */
function solTid(d: Date, lat: number, lon: number, rise: boolean) {
  const rad = Math.PI / 180;
  const N = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 86400000);
  const lngHour = lon / 15;
  const t = N + ((rise ? 6 : 18) - lngHour) / 24;
  const M = 0.9856 * t - 3.289;
  const L = (M + 1.916 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 282.634 + 360) % 360;
  let RA = ((Math.atan(0.91764 * Math.tan(L * rad)) / rad) + 360) % 360;
  RA = (RA + Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90) / 15;
  const sinDec = 0.39782 * Math.sin(L * rad), cosDec = Math.cos(Math.asin(sinDec));
  const cosH = (Math.cos(90.833 * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad));
  if (cosH > 1 || cosH < -1) return null;
  const H = (rise ? 360 - Math.acos(cosH) / rad : Math.acos(cosH) / rad) / 15;
  const UT = (((H + RA - 0.06571 * t - 6.622 - lngHour) % 24) + 24) % 24;
  const at = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) + UT * 3600000);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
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
  const idag = now.getDay(), igar = (idag + 6) % 7;
  for (const sc of state.schedules) {
    if (!sc.on) continue;
    const start = resolveAt(sc.start, now), stop = sc.stop ? resolveAt(sc.stop, now) : null;
    if (sc.days.includes(idag)) {
      if (sc.fade) fadeStep(sc, now);
      if (start === hm && !(sc.lastStart && Date.now() - sc.lastStart < 90000)) runSchedule(sc, 'start');
    }
    // Slutar schemat efter midnatt (t.ex. 22:00–01:00) hör släckningen till gårdagens dag.
    const stopDag = stop && start && stop < start ? igar : idag;
    if (stop === hm && sc.days.includes(stopDag) && !(sc.lastStop && Date.now() - sc.lastStop < 90000)) runSchedule(sc, 'stop');
  }
}

/* ---------- notiser ---------- */

/** Skickar en notis till telefonen om den sortens notis är påslagen i Inställningar. */
let forward: ((key: NotifyKey, title: string, body: string, url: string) => void) | null = null;
/** Molnet registrerar sig här så att varningar även når hushållets andra telefoner. */
export const setAlertForwarder = (f: typeof forward) => { forward = f; };

export function notify(key: NotifyKey, title: string, body: string, url = '/', force = false) {
  if (!state.notify[key] && key !== 'lacka') return Promise.resolve(false);
  if (!force && key !== 'agir' && runsHere()) forward?.(key, title, body, url);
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
  const [sh, sm] = sunTime('sunset', now).split(':').map(Number);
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
  // Äldre knappar sparade "natt" och "film" – de betyder scenerna med samma namn.
  if (a === 'natt' || a === 'film') { const sc = sceneById(a); if (sc) applyScene(sc); }
  else if (a === 'toggle') {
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
  if (a === 'natt' || a === 'film') return sceneById(a)?.label ?? a;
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
    // Morgondagens priser publiceras runt 13 – fråga inte efter dem innan.
    const [a, b] = await Promise.all([fetchPrices(state.region, today), today.getHours() >= 13 ? fetchPrices(state.region, tomorrow).catch(() => null) : Promise.resolve(null)]);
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
