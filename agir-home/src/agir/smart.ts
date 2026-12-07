/**
 * Agirs smarta regler – rena funktioner utan beroenden till appen, så att telefonen och Agir Hub
 * fattar exakt samma beslut. Allt bygger på riktiga data: enheternas läge, vem som är hemma,
 * utetemperaturen och vad hushållet faktiskt gjort.
 */
import type { DeviceStates } from '../devices/types';
import { isLightLike, roomById, type Placement } from '../home/model';

/* ---------------- hemma / borta ---------------- */

export interface Narvaro { user_id: string; namn: string; hemma: boolean; at: number; /** Får stänga av larmet (från servern). */ kanLarma?: boolean }
export type HusLage = 'hemma' | 'borta' | 'okant';

/** Hemma om minst en är hemma, borta om alla som delar sin närvaro är borta. Utan uppgifter: okänt (gör inget). */
export function husLage(rader: Narvaro[]): HusLage {
  if (!rader.length) return 'okant';
  return rader.some((r) => r.hemma) ? 'hemma' : 'borta';
}

/** Avstånd i meter mellan två punkter (haversine). */
export function avstand(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
/** Inom 150 m från hemmet räknas som hemma (GPS i telefoner är sällan exaktare än så). */
export const HEMMA_RADIE = 150;

/* ---------------- proaktiva varningar ---------------- */

export interface Varning {
  /** Samma nyckel varnas högst en gång per sex timmar. */
  key: string;
  kind: 'larm' | 'las' | 'agir' | 'lacka';
  title: string;
  body: string;
  url: string;
}

export interface VarningsLage {
  placements: Placement[];
  devices: DeviceStates;
  ute: number | null;
  hus: HusLage;
  nu: number;
}

const min = (ms: number) => Math.round(ms / 60000);
const rumNamn = (p: Placement) => (roomById(p.room)?.def ?? '');

export function varningar({ placements, devices, ute, hus, nu }: VarningsLage): Varning[] {
  const ut: Varning[] = [];
  const sedan = (id: string) => nu - (devices[id]?.changedAt ?? nu);

  // Fönster öppet länge när det är kallt ute.
  for (const p of placements.filter((x) => x.kind === 'window')) {
    const d = devices[p.id];
    if (d && !d.on && ute !== null && ute < 3 && sedan(p.id) > 10 * 60000) {
      ut.push({ key: `fonster-${p.id}`, kind: 'agir', url: '/klimat', title: `Fönstret i ${rumNamn(p)} står öppet`,
        body: `Det har stått öppet i ${min(sedan(p.id))} minuter och det är ${String(Math.round(ute)).replace('-', '−')}° ute.` });
    }
  }
  // Alla har gått men dörren är olåst.
  const las = placements.find((x) => x.kind === 'lock');
  if (las && hus === 'borta' && devices[las.id] && !devices[las.id].on && sedan(las.id) > 2 * 60000) {
    ut.push({ key: 'olast-borta', kind: 'las', url: '/sakerhet', title: 'Ytterdörren är olåst och ingen är hemma', body: 'Tryck för att låsa den.' });
  }
  // Alla har gått men lampor lyser.
  const tanda = placements.filter((x) => isLightLike(x) && devices[x.id]?.on);
  if (hus === 'borta' && tanda.length && tanda.every((x) => sedan(x.id) > 10 * 60000)) {
    ut.push({ key: 'ljus-borta', kind: 'agir', url: '/ljus', title: `${tanda.length} ${tanda.length === 1 ? 'lampa lyser' : 'lampor lyser'} och ingen är hemma`, body: 'Tryck för att släcka.' });
  }
  // Uttag som stått på länge (kaffebryggare, strykjärn …).
  for (const p of placements.filter((x) => x.kind === 'plug')) {
    const d = devices[p.id];
    if (d?.on && sedan(p.id) > 3 * 3600000) {
      ut.push({ key: `uttag-${p.id}`, kind: 'agir', url: '/kontroller', title: `${p.name} har varit på i ${Math.floor(sedan(p.id) / 3600000)} timmar`, body: `${roomById(p.room)?.name ?? ''} · tryck för att stänga av.` });
    }
  }
  // Frostrisk och golvvärme som inte orkar.
  for (const p of placements.filter((x) => x.kind === 'heat')) {
    const d = devices[p.id];
    if (typeof d?.reading !== 'number') continue;
    if (d.reading < 5) {
      ut.push({ key: `frost-${p.id}`, kind: 'larm', url: '/klimat', title: `Frostrisk i ${rumNamn(p)}`, body: `Det är ${String(d.reading).replace('.', ',')}° inne. Kontrollera värmen och vattenledningarna.` });
    } else if (d.on && d.mode !== 'off' && d.reading < d.value - 3 && sedan(p.id) > 2 * 3600000) {
      ut.push({ key: `kallt-${p.id}`, kind: 'agir', url: '/klimat', title: `${roomById(p.room)?.name ?? 'Rummet'} blir inte varmt`,
        body: `${String(d.reading).replace('.', ',')}° trots ${String(d.value).replace('.', ',')}° inställt i över två timmar. Golvvärmen kan behöva ses över.` });
    }
  }
  return ut;
}

/* ---------------- vanor ---------------- */

export interface Handling { device_id: string; on: boolean | null; value: number | null; at: number }
export interface VaneForslag {
  key: string;
  device_id: string;
  on: boolean;
  /** HH:MM, avrundat till fem minuter. */
  tid: string;
  /** Veckodagar (0 = söndag). */
  dagar: number[];
  antal: number;
  text: string;
}

const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Hittar saker som görs ungefär samma tid flera dagar: samma enhet, samma åtgärd (tänd/släck),
 * inom 20 minuter, minst fyra olika dagar de senaste två veckorna. Redan schemalagda tider föreslås inte.
 */
export function vanor(historik: Handling[], placements: Placement[], schemalagt: { targets: string[]; start: string; stop?: string }[], nu = Date.now()): VaneForslag[] {
  const sedan = nu - 14 * 86400000;
  const grupper = new Map<string, { m: number; dag: string; vd: number }[]>();
  for (const h of historik) {
    if (h.at < sedan || h.on === null) continue;
    const d = new Date(h.at);
    const key = `${h.device_id}|${h.on}`;
    if (!grupper.has(key)) grupper.set(key, []);
    grupper.get(key)!.push({ m: d.getHours() * 60 + d.getMinutes(), dag: d.toDateString(), vd: d.getDay() });
  }
  const ut: VaneForslag[] = [];
  for (const [key, h] of grupper) {
    const [device_id, onStr] = key.split('|');
    const on = onStr === 'true';
    const p = placements.find((x) => x.id === device_id);
    if (!p) continue;
    // Pröva varje tidpunkt som mitt: hur många olika dagar har en händelse inom ±20 min?
    let bast: { mitt: number; traff: typeof h } | null = null;
    for (const c of h) {
      const traff = h.filter((x) => Math.abs(x.m - c.m) <= 20);
      const dagar = new Set(traff.map((x) => x.dag)).size;
      if (dagar >= 4 && (!bast || dagar > new Set(bast.traff.map((x) => x.dag)).size)) bast = { mitt: c.m, traff };
    }
    if (!bast) continue;
    const snitt = Math.round(bast.traff.reduce((a, x) => a + x.m, 0) / bast.traff.length / 5) * 5;
    const tid = hhmm(snitt);
    const vd = new Set(bast.traff.map((x) => x.vd));
    const vardag = [1, 2, 3, 4, 5].filter((x) => vd.has(x)).length, helg = [0, 6].filter((x) => vd.has(x)).length;
    const dagar = helg === 0 ? [1, 2, 3, 4, 5] : vardag === 0 ? [0, 6] : [0, 1, 2, 3, 4, 5, 6];
    // Finns redan ett schema för enheten inom en halvtimme?
    const tidM = (s: string) => (s.startsWith('time:') ? Number(s.slice(5, 7)) * 60 + Number(s.slice(8, 10)) : null);
    const redan = schemalagt.some((sc) => sc.targets.includes(device_id) && [on ? sc.start : sc.stop].some((t) => t && tidM(t) !== null && Math.abs(tidM(t)! - snitt) <= 30));
    if (redan) continue;
    const n = new Set(bast.traff.map((x) => x.dag)).size;
    const nar = dagar.length === 7 ? 'varje dag' : dagar.length === 5 ? 'vardagar' : 'helger';
    ut.push({ key: `vana-${device_id}-${on}-${tid}`, device_id, on, tid, dagar, antal: n,
      text: `${p.name} i ${rumNamn(p)} ${on ? 'tänds' : 'släcks'} runt ${tid} ${nar} (${n} gånger de senaste två veckorna). Ska jag göra det automatiskt?` });
  }
  return ut.sort((a, b) => b.antal - a.antal).slice(0, 3);
}
