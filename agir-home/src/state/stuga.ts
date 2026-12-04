/**
 * Stugläge för fritidshus. Rena regler utan beroenden – samma kod används av appen och av Agir Hub,
 * så att det aldrig spelar någon roll vem som kör hushållet.
 *
 *   frys     – ingen är där: golvvärmen håller frysskyddstemperaturen
 *   forvarm  – ankomsten närmar sig: värmen går upp till komfort i god tid (längre när det är kallt ute)
 *   framme   – ankomsttiden har passerat: stugläget är klart och kan stängas
 */

export interface Stuga {
  on: boolean;
  /** Temperatur när ingen är där (°C). */
  frys: number;
  /** När ni kommer (ms), eller null om ingen ankomst är satt. */
  ankomst: number | null;
  /** Stäng vattnet när stugläget slås på och öppna det inför ankomst. */
  vatten: boolean;
}

export const STUGA_AV: Stuga = { on: false, frys: 10, ankomst: null, vatten: false };

export type StugFas = 'av' | 'frys' | 'forvarm' | 'framme';

/** Hur många timmar före ankomst värmen ska slås på. Golvvärme är trög, och kallare ute tar längre tid. */
export function forvarmTimmar(ute: number | null | undefined) {
  if (ute === null || ute === undefined) return 6;
  if (ute < -20) return 10;
  if (ute < -10) return 8;
  if (ute < 0) return 6;
  if (ute < 8) return 4;
  return 3;
}

export function stugFas(s: Stuga | undefined | null, ute: number | null | undefined, nu = Date.now()): StugFas {
  if (!s?.on) return 'av';
  if (!s.ankomst) return 'frys';
  if (nu >= s.ankomst) return 'framme';
  return nu >= s.ankomst - forvarmTimmar(ute) * 3600000 ? 'forvarm' : 'frys';
}

/** När uppvärmningen börjar (ms), för att visa i appen. */
export const forvarmStart = (s: Stuga, ute: number | null | undefined) => (s.ankomst ? s.ankomst - forvarmTimmar(ute) * 3600000 : null);

/** Frostrisk: någon termometer visar under 5 °C. */
export const FROST = 5;
