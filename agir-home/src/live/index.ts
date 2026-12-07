/**
 * Riktiga data utifrån: spotpris (elprisetjustnu.se) och väder (Open-Meteo).
 * Båda är gratis, kräver ingen nyckel och tillåter anrop direkt från appen.
 * Allt cachas i telefonen, och appen fungerar utan dem.
 */

export type Region = 'SE1' | 'SE2' | 'SE3' | 'SE4';
export const REGIONS: { id: Region; label: string }[] = [
  { id: 'SE1', label: 'SE1 · Luleå' }, { id: 'SE2', label: 'SE2 · Sundsvall' },
  { id: 'SE3', label: 'SE3 · Stockholm' }, { id: 'SE4', label: 'SE4 · Malmö' },
];

export interface DayPrices { date: string; hours: number[] }

const ymd = (d: Date) => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Spotpris per timme (kr/kWh, exkl. moms och nät). Kvartspriser slås ihop till timmar. null om dagen inte är publicerad än. */
export async function fetchPrices(region: Region, day: Date): Promise<DayPrices | null> {
  const key = `agir.pris.${region}.${ymd(day)}`;
  try { const c = localStorage.getItem(key); if (c) return JSON.parse(c); } catch { /* ingen cache */ }
  const res = await fetch(`https://www.elprisetjustnu.se/api/v1/prices/${ymd(day)}_${region}.json`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Elpris ${res.status}`);
  const rows = (await res.json()) as { SEK_per_kWh: number; time_start: string }[];
  const sum = Array(24).fill(0), n = Array(24).fill(0);
  for (const r of rows) { const h = new Date(r.time_start).getHours(); sum[h] += r.SEK_per_kWh; n[h]++; }
  const out = { date: ymd(day), hours: sum.map((v, h) => (n[h] ? Math.round((v / n[h]) * 1000) / 1000 : NaN)) };
  try { localStorage.setItem(key, JSON.stringify(out)); } catch { /* fullt */ }
  return out;
}

export interface Place { name: string; lat: number; lon: number }

/** Söker en ort, t.ex. "Hudiksvall". */
export async function geocode(name: string): Promise<Place | null> {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=sv&countryCode=SE&name=${encodeURIComponent(name)}`);
  if (!res.ok) throw new Error(`Ortsökning ${res.status}`);
  const j = await res.json() as { results?: { name: string; latitude: number; longitude: number; admin1?: string }[] };
  const r = j.results?.[0];
  return r ? { name: r.admin1 && r.admin1 !== r.name ? `${r.name}, ${r.admin1}` : r.name, lat: r.latitude, lon: r.longitude } : null;
}

/** Utetemperatur just nu. */
export async function fetchOutdoor(p: Place): Promise<number> {
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&current=temperature_2m&timezone=auto`);
  if (!res.ok) throw new Error(`Väder ${res.status}`);
  const j = await res.json() as { current?: { temperature_2m?: number } };
  if (typeof j.current?.temperature_2m !== 'number') throw new Error('Väder saknas');
  return j.current.temperature_2m;
}
