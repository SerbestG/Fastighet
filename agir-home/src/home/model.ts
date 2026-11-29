import type { DeviceKind, DeviceState, DeviceStates } from '../devices/types';

/** Ritningens koordinater: varje våning är 350 × 380 punkter. */
export const PLAN_W = 350;
export const PLAN_H = 380;

export type FloorId = 'e' | 'o';

export interface Room {
  id: string;
  name: string;
  floor: FloorId;
  x: number;
  y: number;
  w: number;
  h: number;
  area: string;
  /** Bestämd form: "i köket", "i barnrummet". */
  def: string;
  /** Grundlast i kW som inte kommer från styrda enheter (vitvaror m.m.). */
  base: number;
}

export interface Placement {
  id: string;
  kind: DeviceKind;
  room: string;
  floor: FloorId;
  x: number;
  y: number;
  name: string;
  /** Plugg: 'dim' eller 'onoff'. Knapp: 'rotary' eller 'push'. */
  variant?: string;
  /** Produkt i Agir-sortimentet, t.ex. "Agir Dosdimmer D1". */
  product?: string;
}

/** Enheter som ger ljus och därför får rummet att glöda. */
export const isLightLike = (p: Pick<Placement, 'kind' | 'variant'>) =>
  p.kind === 'light' || p.kind === 'strip' || (p.kind === 'plug' && p.variant === 'dim');

/** Enheter som har en dimbar nivå och ljusfärg. */
export const isDimmable = isLightLike;

/** Kundens hem. Ändras här när Agir installeras hos en ny kund. */
export const HOME = { name: 'Djurhuden 8', short: 'Djurhuden', area: 'ca 26 m²' };

/** Ett plan. Listan har bara ett plan, så appen visar ingen våningsväljare. */
export const FLOORS: { id: FloorId; label: string }[] = [
  { id: 'e', label: 'Huset' },
];

const r = (floor: FloorId, id: string, name: string, x: number, y: number, w: number, h: number, area: string, base: number, def: string): Room =>
  ({ id, name, floor, x, y, w, h, area, base, def });

/*
 * Djurhuden 8 enligt planritningen: 7 500 × ca 4 800 mm.
 * Sovrum 2 900 mm brett, kök och vardagsrum 2 400 mm, badrum och entré 2 200 mm,
 * altan i trä framför köket och entrén. Skala: 350 punkter = 7 500 mm.
 */
const OY = 23;
export const ROOMS: Room[] = [
  r('e', 'sov', 'Sovrum', 0, OY, 135, 224, '8,8 m²', 0.02, 'sovrummet'),
  r('e', 'kok', 'Kök & vardagsrum', 135, OY, 112, 224, '10,5 m²', 0.5, 'köket'),
  r('e', 'bad', 'Badrum', 247, OY, 103, 107, '3,4 m²', 0.05, 'badrummet'),
  r('e', 'entre', 'Entré', 247, OY + 107, 103, 117, '', 0.01, 'entrén'),
  r('e', 'altan', 'Altan', 147, OY + 224, 203, 110, '', 0, 'altanen'),
];

export const WINDOWS: Record<FloorId, [number, number, number, number][]> = {
  e: [[168, OY - 2, 56, 3], [280, OY - 2, 27, 3], [-2, OY + 55, 3, 79], [42, OY + 223, 56, 3], [140, OY + 223, 107, 3]],
  o: [],
};

const p = (id: string, kind: DeviceKind, room: string, x: number, y: number, name: string, product?: string, variant?: string): Placement => {
  const floor = ROOMS.find((rm) => rm.id === room)!.floor;
  return { id, kind, room, floor, x, y: y + OY, name, product, variant };
};

export const PLACEMENTS: Placement[] = [
  p('l1', 'light', 'sov', 68, 80, 'Taklampa', 'Sunricher Dosdimmer'),
  p('h1', 'heat', 'sov', 30, 185, 'Värme', 'Agir Termostat T1'),
  p('w1', 'window', 'sov', 14, 95, 'Fönster', 'Agir Fönstersensor'),
  p('b1', 'blind', 'sov', 100, 22, 'Mörkläggning', 'Agir Jalusi J1'),
  p('l2', 'light', 'kok', 190, 75, 'Taklampa', 'Agir Dosdimmer D1'),
  p('st1', 'strip', 'kok', 160, 28, 'LED-list bänk', 'Agir LED-driver L10'),
  p('h2', 'heat', 'kok', 222, 192, 'Golvvärme', 'Agir Termostat T1'),
  p('p2', 'plug', 'kok', 225, 28, 'Kaffebryggare', 'Agir Plugg P1', 'onoff'),
  p('m1', 'media', 'kok', 170, 150, 'Högtalare'),
  p('l3', 'light', 'bad', 300, 40, 'Spotlights', 'Agir Dosdimmer D1'),
  p('r1', 'relay', 'bad', 268, 82, 'Fläkt', 'Agir Relä R1'),
  p('h3', 'heat', 'bad', 330, 85, 'Golvvärme', 'Agir Termostat T1'),
  p('s1', 'leak', 'bad', 330, 22, 'Läckagevakt', 'Agir Läckagevakt'),
  p('l4', 'light', 'entre', 300, 135, 'Taklampa', 'Agir Dosdimmer D1'),
  p('mo1', 'motion', 'entre', 265, 128, 'Rörelsevakt', 'Agir Rörelsevakt M1'),
  p('bt1', 'button', 'entre', 268, 200, 'Knapp vid dörren', 'Agir Knapp K1', 'push'),
  p('k1', 'lock', 'entre', 322, 205, 'Ytterdörr', 'Smart lås'),
  p('r2', 'relay', 'altan', 200, 270, 'Utebelysning', 'Agir Relä R1'),
  p('c1', 'camera', 'altan', 318, 255, 'Kamera'),
  p('e1', 'charger', 'altan', 262, 300, 'Laddbox', 'Agir Laddbox'),
];

const S = (on: boolean, value: number, extra: Partial<DeviceState> = {}): DeviceState => ({ on, value, ...extra });

/** Utgångsläget för demot: en vanlig kväll hemma, inget som behöver åtgärdas. */
export const INITIAL_STATES: DeviceStates = {
  l1: S(false, 40, { tone: 'warm' }), h1: S(true, 19.5, { mode: 'eco', reading: 19.7 }), w1: S(true, 0, { battery: 94 }), b1: S(true, 100),
  l2: S(true, 70, { tone: 'warm' }), st1: S(true, 50, { tone: 'auto' }), h2: S(true, 21.5, { mode: 'comfort', reading: 21.3 }),
  p2: S(false, 0, { power: 1.1 }), m1: S(false, 25),
  l3: S(false, 80, { tone: 'neutral' }), r1: S(false, 0), h3: S(true, 23, { mode: 'comfort', reading: 22.6 }), s1: S(true, 0, { battery: 97 }),
  l4: S(true, 30, { tone: 'warm' }), mo1: S(true, 2, { lux: 12, battery: 99 }), bt1: S(true, 0, { mode: 'allt-av', battery: 100 }), k1: S(true, 0),
  r2: S(false, 0), c1: S(true, 0),
  e1: S(true, 80, { mode: 'smart' }),
};

/** Standardläge för en ny enhet av ett visst slag. */
export function defaultState(kind: DeviceKind): DeviceState {
  switch (kind) {
    case 'light': return S(true, 70, { tone: 'warm' });
    case 'heat': return S(true, 21, { mode: 'comfort', reading: 20.5 });
    case 'blind': return S(true, 100);
    case 'media': return S(false, 25);
    case 'charger': return S(false, 80, { mode: 'smart' });
    case 'leak': return S(true, 0, { battery: 100 });
    case 'strip': return S(true, 60, { tone: 'auto' });
    case 'plug': return S(false, 50, { tone: 'warm', power: 0.06 });
    case 'relay': return S(false, 0);
    case 'motion': return S(true, 2, { lux: 20, battery: 100 });
    case 'button': return S(true, 0, { mode: 'toggle', battery: 100 });
    default: return S(true, 0);
  }
}

export const roomById = (id: string) => ROOMS.find((rm) => rm.id === id);
export const roomsOn = (floor: FloorId) => ROOMS.filter((rm) => rm.floor === floor);

export const KIND_LABEL: Record<DeviceKind, string> = {
  light: 'Ljus', heat: 'Golvvärme', lock: 'Lås', blind: 'Persienn', camera: 'Kamera',
  leak: 'Läckagevakt', window: 'Fönster', media: 'Högtalare', charger: 'Laddbox',
  strip: 'LED-list', relay: 'Relä', plug: 'Smart plugg', motion: 'Rörelsevakt', button: 'Knapp',
};

/** Batteridrivna enheter (resten är nätanslutna och förstärker Thread-nätet). */
export const BATTERY_KINDS: DeviceKind[] = ['leak', 'window', 'motion', 'button'];
