/**
 * Agir Energy – energimotorn.
 *
 * Regler som gäller överallt:
 *  - Ingen siffra hittas på. Förbrukning räknas bara för tid då Agir faktiskt har följt huset.
 *    Luckor (appen stängd, ingen hubb) fylls inte i – de syns som täckningsgrad.
 *  - Varje kWh är märkt: "uppmätt" (enheten rapporterar själv sin effekt) eller "uppskattat"
 *    (räknat från enhetens läge och typisk effekt).
 *  - Kostnaden räknas på timpriset den timmen. Var priset ett typiskt dygn (inte spotpris) märks kostnaden som uppskattad.
 *
 * Rena funktioner utan webbläsare, så att samma motor kan köras i Agir Hub och i tester.
 */

export type EnergiKalla = 'uppmatt' | 'uppskattat';

/** En hink: kWh uppskattat (u), kWh uppmätt (m), kronor (kr), minuter med data (min), om priset var riktigt spotpris (spot). */
export interface Hink { u: number; m: number; kr: number; min: number; spot: boolean }

export interface EnergiLogg {
  /** Första mätningen (ms), eller 0 om inget har mätts. */
  start: number;
  /** Senaste mätningen (ms). */
  senast: number;
  /** Per timme, nyckel "YYYY-MM-DD HH" (lokal tid). Sparas 48 timmar bakåt. */
  timmar: Record<string, Hink>;
  /** Per dag, nyckel "YYYY-MM-DD". Sparas drygt ett år. */
  dagar: Record<string, Hink>;
}

export const tomLogg = (): EnergiLogg => ({ start: 0, senast: 0, timmar: {}, dagar: {} });

/** Längsta lucka mellan två mätningar som räknas. Längre luckor = ingen data, inte en gissning. */
export const MAX_LUCKA_MS = 5 * 60000;

const p2 = (n: number) => String(n).padStart(2, '0');
export const dagNyckel = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const timNyckel = (d: Date) => `${dagNyckel(d)} ${p2(d.getHours())}`;
const tomHink = (): Hink => ({ u: 0, m: 0, kr: 0, min: 0, spot: true });

function lagg(h: Record<string, Hink>, k: string, u: number, m: number, kr: number, min: number, spot: boolean) {
  const x = h[k] ?? (h[k] = tomHink());
  x.u += u; x.m += m; x.kr += kr; x.min += min; x.spot = x.spot && spot;
}

export interface Matning {
  /** Effekt just nu som är uppskattad (kW). */
  kwUppskattat: number;
  /** Effekt just nu som enheterna själva rapporterar (kW). */
  kwUppmatt: number;
  /** Elpris den här timmen (kr/kWh). */
  pris: number;
  /** true = riktigt spotpris, false = typiskt dygn. */
  spot: boolean;
}

/**
 * Lägger till förbrukningen sedan förra mätningen. Returnerar en ny logg.
 * Är det för länge sedan förra mätningen (appen var stängd) räknas bara nuet som startpunkt.
 */
export function sampla(logg: EnergiLogg, nu: number, m: Matning): EnergiLogg {
  const ny: EnergiLogg = { start: logg.start || nu, senast: nu, timmar: { ...logg.timmar }, dagar: { ...logg.dagar } };
  const dt = nu - logg.senast;
  if (logg.senast && dt > 0 && dt <= MAX_LUCKA_MS) {
    const h = dt / 3600000;
    const u = Math.max(0, m.kwUppskattat) * h, mm = Math.max(0, m.kwUppmatt) * h;
    const kr = (u + mm) * Math.max(0, m.pris);
    const d = new Date(nu);
    // Kopiera hinkarna som ändras så att den gamla loggen förblir orörd.
    const tk = timNyckel(d), dk = dagNyckel(d);
    ny.timmar[tk] = { ...(ny.timmar[tk] ?? tomHink()) };
    ny.dagar[dk] = { ...(ny.dagar[dk] ?? tomHink()) };
    lagg(ny.timmar, tk, u, mm, kr, dt / 60000, m.spot);
    lagg(ny.dagar, dk, u, mm, kr, dt / 60000, m.spot);
  }
  // Städa: timmar äldre än 48 h, dagar äldre än 400 dagar.
  const timGrans = timNyckel(new Date(nu - 48 * 3600000)), dagGrans = dagNyckel(new Date(nu - 400 * 86400000));
  for (const k of Object.keys(ny.timmar)) if (k < timGrans) delete ny.timmar[k];
  for (const k of Object.keys(ny.dagar)) if (k < dagGrans) delete ny.dagar[k];
  return ny;
}

export type Period = 'dag' | 'vecka' | 'manad' | 'ar';
export const PERIOD_NAMN: Record<Period, string> = { dag: 'Idag', vecka: '7 dagar', manad: '30 dagar', ar: '12 månader' };

export interface Stapel { nyckel: string; etikett: string; kwh: number; harData: boolean }
export interface Sammanfattning {
  period: Period;
  kwh: number;
  uppmatt: number;
  uppskattat: number;
  kr: number;
  /** Kostnaden bygger helt på riktiga spotpriser. */
  krSpot: boolean;
  /** Andel av perioden (0–1) som Agir har data för. */
  tackning: number;
  staplar: Stapel[];
  harData: boolean;
}

const MAN = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

export function sammanfatta(logg: EnergiLogg, period: Period, nu: number): Sammanfattning {
  const d0 = new Date(nu);
  const staplar: Stapel[] = [];
  let u = 0, m = 0, kr = 0, min = 0, spot = true, mojligaMin = 0;
  const ta = (h: Hink | undefined) => { if (!h) return; u += h.u; m += h.m; kr += h.kr; min += h.min; spot = spot && h.spot; };

  if (period === 'dag') {
    for (let h = 0; h <= d0.getHours(); h++) {
      const k = `${dagNyckel(d0)} ${p2(h)}`, x = logg.timmar[k];
      ta(x); staplar.push({ nyckel: k, etikett: p2(h), kwh: x ? x.u + x.m : 0, harData: !!x && x.min > 0 });
    }
    mojligaMin = d0.getHours() * 60 + d0.getMinutes();
  } else if (period === 'ar') {
    for (let i = 11; i >= 0; i--) {
      const md = new Date(d0.getFullYear(), d0.getMonth() - i, 1);
      const prefix = `${md.getFullYear()}-${p2(md.getMonth() + 1)}`;
      let kwh = 0, har = false;
      for (const [k, x] of Object.entries(logg.dagar)) if (k.startsWith(prefix)) { ta(x); kwh += x.u + x.m; har = har || x.min > 0; }
      staplar.push({ nyckel: prefix, etikett: MAN[md.getMonth()], kwh, harData: har });
    }
    mojligaMin = 365 * 1440;
  } else {
    const n = period === 'vecka' ? 7 : 30;
    for (let i = n - 1; i >= 0; i--) {
      const dd = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - i);
      const k = dagNyckel(dd), x = logg.dagar[k];
      ta(x); staplar.push({ nyckel: k, etikett: n === 7 ? ['sön', 'mån', 'tis', 'ons', 'tor', 'fre', 'lör'][dd.getDay()] : String(dd.getDate()), kwh: x ? x.u + x.m : 0, harData: !!x && x.min > 0 });
    }
    mojligaMin = (n - 1) * 1440 + d0.getHours() * 60 + d0.getMinutes();
  }
  return {
    period, kwh: u + m, uppmatt: m, uppskattat: u, kr, krSpot: spot && min > 0,
    tackning: mojligaMin > 0 ? Math.min(1, min / mojligaMin) : 0,
    staplar, harData: min > 0,
  };
}

/** Insikter som bara visas när det finns data nog att säga något sant. */
export interface Insikt { id: string; text: string; kalla: 'data' | 'rad' }

export function insikter(logg: EnergiLogg, nu: number): Insikt[] {
  const ut: Insikt[] = [];
  const dagar = Object.entries(logg.dagar).filter(([, x]) => x.min >= 12 * 60);
  if (dagar.length < 3) return ut;
  // Dyraste timmarna på dygnet efter faktisk förbrukning (senaste 48 h).
  const perTimme = new Array(24).fill(0) as number[];
  for (const [k, x] of Object.entries(logg.timmar)) perTimme[Number(k.slice(-2))] += x.u + x.m;
  const topp = perTimme.indexOf(Math.max(...perTimme));
  if (perTimme[topp] > 0) ut.push({ id: 'topp', kalla: 'data', text: `Mest el går mellan ${p2(topp)} och ${p2((topp + 1) % 24)} (senaste två dygnen).` });
  // Snittpris per kWh jämfört med periodens förbrukning.
  const kwh = dagar.reduce((a, [, x]) => a + x.u + x.m, 0), kr = dagar.reduce((a, [, x]) => a + x.kr, 0);
  if (kwh > 0) ut.push({ id: 'snitt', kalla: 'data', text: `Ni har betalat i snitt ${(kr / kwh).toFixed(2).replace('.', ',')} kr/kWh i spotpris för det Agir har följt.` });
  const igar = logg.dagar[dagNyckel(new Date(nu - 86400000))];
  const snitt = kwh / dagar.length;
  if (igar && igar.min >= 20 * 60 && snitt > 0) {
    const diff = (igar.u + igar.m) / snitt - 1;
    if (Math.abs(diff) >= 0.15) ut.push({ id: 'igar', kalla: 'data', text: `I går gick det åt ${Math.round(Math.abs(diff) * 100)} % ${diff > 0 ? 'mer' : 'mindre'} el än ett vanligt dygn.` });
  }
  return ut;
}

/**
 * Framtida källor. Gränssnittet finns så att solceller, batteri, elmätare och dynamiska nätavgifter
 * kan kopplas in utan att energimotorn byggs om. Inget av detta visas i appen förrän en riktig källa finns.
 */
export interface EnergiKallaAdapter {
  id: 'solceller' | 'batteri' | 'elmatare' | 'laddbox' | 'natavgift';
  /** Effekt just nu i kW. Positiv = förbrukning, negativ = produktion eller export. */
  effekt(): Promise<number | null>;
}
