import type { DeviceKind } from '../devices/types';

/**
 * Var enheterna sitter i Agirs rumsfoton (procent av bilden). Bubblorna läggs där motsvarande sak
 * syns i fotot: en lampa vid en lampa, låset vid dörren. På kundens egna foton vet vi inte var något
 * sitter, så där läggs bubblorna jämnt i övre delen. Bubblan visar alltid enhetens rapporterade läge.
 */
export type Plats = 'ljus' | 'las' | 'fonster' | 'ovrigt';
type Ankare = { x: number; y: number; plats: Plats };

const A = (plats: Plats, ...p: [number, number][]) => p.map(([x, y]) => ({ x, y, plats }));

export const ANKARE: Record<string, Ankare[]> = {
  kok: [...A('ljus', [43, 30], [17, 42], [9, 56]), ...A('fonster', [80, 30]), ...A('ovrigt', [60, 70], [32, 72])],
  sov: [...A('ljus', [11, 46], [50, 18]), ...A('fonster', [80, 32]), ...A('ovrigt', [86, 64], [48, 64])],
  bad: [...A('ljus', [62, 12], [20, 30]), ...A('fonster', [48, 36]), ...A('ovrigt', [72, 52], [28, 68])],
  entre: [...A('ljus', [51, 12], [8, 60]), ...A('las', [55, 52]), ...A('fonster', [68, 42]), ...A('ovrigt', [85, 80])],
  altan: [...A('ljus', [14, 20], [50, 66]), ...A('fonster', [30, 40]), ...A('ovrigt', [24, 72], [76, 52])],
};

const JAMNT: [number, number][] = [[20, 26], [50, 20], [80, 26], [35, 58]];

export const platsFor = (kind: DeviceKind, variant?: string): Plats =>
  kind === 'light' || kind === 'strip' || (kind === 'plug' && variant === 'dim') ? 'ljus'
    : kind === 'lock' ? 'las' : kind === 'window' || kind === 'blind' ? 'fonster' : 'ovrigt';

/** Enheter som är värda en bubbla: sådant man styr eller vill se läget på. Sensorer utan läge visas inte. */
export const VISAS: DeviceKind[] = ['light', 'strip', 'plug', 'relay', 'lock', 'window', 'blind', 'heat', 'media', 'charger'];

export function placera<T extends { id: string; kind: DeviceKind; variant?: string }>(enheter: T[], rum: string, egetFoto: boolean, max = 4): { e: T; x: number; y: number }[] {
  const lista = enheter.filter((e) => VISAS.includes(e.kind));
  if (egetFoto || !ANKARE[rum]) return lista.slice(0, Math.min(max, JAMNT.length)).map((e, i) => ({ e, x: JAMNT[i][0], y: JAMNT[i][1] }));
  const lediga = [...ANKARE[rum]];
  const ut: { e: T; x: number; y: number }[] = [];
  for (const e of lista) {
    if (ut.length >= max) break;
    const i = lediga.findIndex((a) => a.plats === platsFor(e.kind, e.variant));
    if (i < 0) continue; // ingen plats i fotot som passar – hellre ingen bubbla än en på fel ställe
    ut.push({ e, x: lediga[i].x, y: lediga[i].y });
    lediga.splice(i, 1);
  }
  return ut;
}
