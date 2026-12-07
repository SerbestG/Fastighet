import type { AlarmMode } from '../devices/types';

/**
 * Atmosfär: husets läge just nu, översatt till ljus och färg i bakgrunden.
 * Ren funktion utan sidoeffekter. Allt som går in är bekräftat läge – en lampa som bara är
 * begärd räknas inte som tänd, och ett reservpris (typiskt dygn) färgar aldrig bakgrunden.
 */
export type Fas = 'natt' | 'gryning' | 'dag' | 'skymning';
export type PrisLage = 'lag' | 'normal' | 'hog' | 'okand';

export interface AtmosfarIn {
  nu: Date;
  /** "HH:MM" från sunTime(). */
  soluppgang: string;
  solnedgang: string;
  /** Lampor som bevisligen lyser (inte väntande). */
  tanda: number;
  /** Alla ljuskällor i huset. */
  lampor: number;
  larm: AlarmMode;
  /** Dagens riktiga timpriser, eller null om bara reservkurvan finns. */
  priser: (number | null)[] | null;
}

export interface Atmosfar {
  fas: Fas;
  /** 0 = natt, 1 = mitt på dagen. Mjuk övergång kring sol upp och ned. */
  dagsljus: number;
  /** Andel av husets lampor som lyser, 0–1. */
  ljus: number;
  larmat: boolean;
  pris: PrisLage;
}

const SKYMNING_MIN = 60;
const minuter = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const klamp = (x: number) => Math.max(0, Math.min(1, x));

export function fasFor(nu: Date, upp: string, ned: string): Fas {
  const t = nu.getHours() * 60 + nu.getMinutes(), u = minuter(upp), n = minuter(ned);
  if (Math.abs(t - u) <= SKYMNING_MIN) return 'gryning';
  if (Math.abs(t - n) <= SKYMNING_MIN) return 'skymning';
  return t > u && t < n ? 'dag' : 'natt';
}

export function dagsljus(nu: Date, upp: string, ned: string): number {
  const t = nu.getHours() * 60 + nu.getMinutes(), u = minuter(upp), n = minuter(ned);
  const in_ = klamp((t - (u - SKYMNING_MIN)) / (2 * SKYMNING_MIN));
  const ut = klamp(((n + SKYMNING_MIN) - t) / (2 * SKYMNING_MIN));
  return Math.round(Math.min(in_, ut) * 100) / 100;
}

/** Elpriset just nu jämfört med dygnets snitt. Okänt utan riktiga priser. */
export function prisLage(priser: (number | null)[] | null, timme: number): PrisLage {
  if (!priser) return 'okand';
  const ok = priser.filter((x): x is number => typeof x === 'number' && !Number.isNaN(x));
  const nu = priser[timme];
  if (ok.length < 12 || typeof nu !== 'number' || Number.isNaN(nu)) return 'okand';
  const snitt = ok.reduce((a, b) => a + b, 0) / ok.length;
  if (snitt <= 0) return 'normal';
  if (nu <= snitt * 0.8) return 'lag';
  if (nu >= snitt * 1.25) return 'hog';
  return 'normal';
}

export function atmosfar(i: AtmosfarIn): Atmosfar {
  return {
    fas: fasFor(i.nu, i.soluppgang, i.solnedgang),
    dagsljus: dagsljus(i.nu, i.soluppgang, i.solnedgang),
    ljus: i.lampor > 0 ? Math.round((Math.min(i.tanda, i.lampor) / i.lampor) * 100) / 100 : 0,
    larmat: i.larm !== 'off',
    pris: prisLage(i.priser, i.nu.getHours()),
  };
}
