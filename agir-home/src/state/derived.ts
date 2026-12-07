import type { DeviceStates } from '../devices/types';
import { isLightLike, ROOMS, type Placement } from '../home/model';
import type { AppState } from './store';
import { allPlacements, getState, isDemoDevice } from './store';
import { getLogg } from '../energy/logg';
import { dagNyckel } from '../energy/engine';

export const fmtNum = (v: number, d = 1) => (Number.isInteger(v) && d === 1 ? String(v) : v.toFixed(d)).replace('.', ',').replace('-', '−');
export const fmtTemp = (v: number) => fmtNum(Math.round(v * 10) / 10) + '°';
export const fmtKw = (v: number) => fmtNum(Math.round(v * 10) / 10) + ' kW';
export const clock = (t: number) => new Date(t).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });

/** Reserv när riktiga priser saknas: ett typiskt novemberdygn i SE3 (kr/kWh). Visas alltid som "uppskattat". */
export const PRICE_CURVE = [0.24, 0.2, 0.18, 0.18, 0.19, 0.26, 0.58, 1.12, 1.34, 0.96, 0.71, 0.62, 0.55, 0.52, 0.58, 0.74, 1.18, 1.62, 1.84, 1.41, 0.98, 0.72, 0.51, 0.33];

const saknas = (x: number | null | undefined) => x === null || x === undefined || Number.isNaN(x);

/** Timpriser idag (och i morgon när de publicerats, ca kl 13). live = riktiga spotpriser. */
export function priceHours() {
  const p = getState().prices;
  // En timme som saknas (sommartid, eller null efter att ha sparats i telefonen) är inte gratis – använd ett typiskt pris.
  const today = p.today && p.today.some((x) => !saknas(x)) ? p.today.map((x, h) => (saknas(x) ? PRICE_CURVE[h] : x)) : PRICE_CURVE;
  return { today, tomorrow: p.tomorrow, live: !!p.today, region: getState().region };
}
export const priceNow = () => priceHours().today[new Date().getHours()];

/**
 * Billigaste sammanhängande timmarna framåt i tiden (inom 24 h), för golvvärme och laddning.
 * Räknar på riktiga priser idag och i morgon när de finns.
 */
export function cheapestWindow(len = 3) {
  const { today, tomorrow } = priceHours();
  const h0 = new Date().getHours();
  const seq: { h: number; p: number; dag: 0 | 1 }[] = [];
  for (let h = h0; h < 24; h++) seq.push({ h, p: today[h], dag: 0 });
  for (let h = 0; seq.length < 24; h++) seq.push({ h, p: tomorrow && !saknas(tomorrow[h]) ? tomorrow[h] : today[h], dag: 1 });
  let best = 0, bestAvg = Infinity;
  for (let i = 0; i + len <= seq.length; i++) {
    const avg = seq.slice(i, i + len).reduce((a, x) => a + x.p, 0) / len;
    if (avg < bestAvg - 1e-9) { bestAvg = avg; best = i; }
  }
  const from = seq[best].h, to = (from + len) % 24, dag = seq[best].dag;
  const when = dag === 0 ? (from >= 18 ? 'i kväll' : best === 0 ? 'nu' : 'idag') : from < 6 ? 'i natt' : 'i morgon';
  const hh = (h: number) => String(h).padStart(2, '0');
  return { from, to, price: bestAvg, when, label: `${hh(from)}–${hh(to)}` };
}

export function lightsOn(s: AppState) {
  return allPlacements(s).filter((p) => isLightLike(p) && s.devices[p.id]?.on);
}

export function openWindows(s: AppState) {
  return allPlacements(s).filter((p) => p.kind === 'window' && s.devices[p.id] && !s.devices[p.id].on);
}

export function indoorTemp(s: AppState) {
  const r = allPlacements(s).filter((p) => p.kind === 'heat').map((p) => s.devices[p.id]?.reading).filter((x): x is number => typeof x === 'number');
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : 21.8;
}

/** Effekt i kW för en enhet just nu. */
export function devicePower(p: Placement, d: DeviceStates): number {
  const s = d[p.id];
  if (!s) return 0;
  switch (p.kind) {
    case 'light': return s.on ? 0.04 * (s.value / 100) + 0.004 : 0;
    case 'heat': {
      if (!s.on || s.mode === 'off') return 0;
      const heating = (s.reading ?? s.value) < s.value + 0.2;
      return heating ? (s.mode === 'eco' ? 0.22 : 0.42) : 0.06;
    }
    case 'media': return s.on ? 0.03 : 0.002;
    case 'charger': {
      if (!s.on) return 0;
      // Mäter laddboxen själv används det, annars en vanlig 11 kW-box på 7,4 kW (32 A, en fas). Visas som uppskattat.
      return s.charging ? (s.power ?? 7.4) : 0;
    }
    case 'camera': return 0.005;
    case 'strip': return s.on ? 0.03 * (s.value / 100) + 0.002 : 0;
    case 'relay': return s.on ? (p.name.toLowerCase().includes('fläkt') ? 0.025 : 0.04) : 0;
    case 'plug':
      if (!s.on) return 0.001;
      return p.variant === 'dim' ? 0.035 * (s.value / 100) + 0.003 : (s.power ?? 0.05);
    default: return 0;
  }
}

export function roomPower(s: AppState, roomId: string) {
  const rm = ROOMS.find((r) => r.id === roomId);
  return (rm?.base ?? 0) + allPlacements(s).filter((p) => p.room === roomId).reduce((a, p) => a + devicePower(p, s.devices), 0);
}

export function totalPower(s: AppState) {
  return ROOMS.reduce((a, r) => a + roomPower(s, r.id), 0);
}

/** Rapporterar enheten själv sin effekt (riktig enhet med effektmätning)? Då är värdet uppmätt, inte uppskattat. */
export function arUppmatt(p: Placement, d: DeviceStates): boolean {
  const s = d[p.id];
  return !!s && typeof s.power === 'number' && (p.kind === 'plug' || p.kind === 'charger' || p.kind === 'relay') && !isDemoDevice(p.id);
}

/** Husets effekt just nu, delad i uppmätt (enheterna rapporterar själva) och uppskattat (räknat från läge och typisk effekt). */
export function effektDelad(s: AppState) {
  let uppmatt = 0, uppskattat = ROOMS.reduce((a, r) => a + (r.base ?? 0), 0);
  for (const p of allPlacements(s)) {
    const kw = devicePower(p, s.devices);
    if (arUppmatt(p, s.devices)) uppmatt += kw; else uppskattat += kw;
  }
  return { uppmatt, uppskattat };
}

/** Förbrukning hittills idag (kWh) enligt energiloggen – bara tid då Agir har följt huset. */
export function kwhToday(_s?: AppState) {
  const h = getLogg().dagar[dagNyckel(new Date())];
  return h ? h.u + h.m : 0;
}

export const heatColor = (t: number) => (t >= 23.5 ? '226,96,52' : t >= 21.5 ? '240,146,80' : t >= 20.5 ? '242,190,120' : '110,150,210');

const ago = (t?: number) => {
  if (!t) return 'ingen rörelse idag';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'rörelse nu' : m < 60 ? `rörelse för ${m} min sedan` : `rörelse ${clock(t)}`;
};

/** Kort status för en enhet, t.ex. "70 % · varm" eller "Låst". */
export function deviceStatus(p: Placement, s: AppState): string {
  const d = s.devices[p.id];
  if (!d) return 'Ansluter …';
  const timer = d.on && d.timerUntil ? ` · av ${clock(d.timerUntil)}` : '';
  switch (p.kind) {
    case 'light': case 'strip': return d.on ? `${d.value} %${d.tone === 'auto' ? ' · dygnsrytm' : ''}${timer}` : 'Av';
    case 'plug': return d.on ? (p.variant === 'dim' ? `${d.value} %` : `På · ${fmtKw(devicePower(p, s.devices))}`) + timer : 'Av';
    case 'relay': return (d.on ? 'På' : 'Av') + timer;
    case 'heat': return d.mode === 'off' || !d.on ? 'Av' : `${fmtTemp(d.reading ?? d.value)} → ${fmtTemp(d.value)}`;
    case 'lock': return d.on ? 'Låst' : 'Olåst';
    case 'blind': return d.value === 0 ? 'Stängd' : d.value === 100 ? 'Öppen' : `${d.value} % öppen`;
    case 'camera': return d.on ? 'Live' : 'Offline';
    case 'leak': return d.alert ? 'Vatten!' : d.on ? 'Torrt' : 'Vattnet avstängt';
    case 'window': return d.on ? 'Stängt' : 'Öppet';
    case 'media': return d.on ? `Spelar · ${d.value} %` : 'Pausad';
    case 'charger': return d.mode === 'now' ? 'Laddar nu' : d.mode === 'pause' ? 'Pausad' : 'Smart laddning';
    case 'motion': return `${d.on ? 'Tänder vid rörelse' : 'Bara avkänning'} · ${ago(d.lastMotion)}`;
    case 'button': return { toggle: 'Tänd/släck rummet', natt: 'Godnatt', 'allt-av': 'Allt av', film: 'Film' }[d.mode as string] ?? 'Tänd/släck rummet';
    default: return '';
  }
}
