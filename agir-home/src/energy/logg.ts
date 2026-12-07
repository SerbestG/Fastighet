/** Energiloggen i den här telefonen. Sparas lokalt; ingen siffra fylls i för tid då Agir inte följde huset. */
import { sampla, tomLogg, type EnergiLogg, type Matning } from './engine';

const KEY = 'agir.energi.v1';
let logg: EnergiLogg = (() => {
  try { const r = localStorage.getItem(KEY); return r ? { ...tomLogg(), ...(JSON.parse(r) as EnergiLogg) } : tomLogg(); } catch { return tomLogg(); }
})();
const subs = new Set<() => void>();

export const getLogg = () => logg;
export const subscribeLogg = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function registrera(nu: number, m: Matning) {
  logg = sampla(logg, nu, m);
  try { localStorage.setItem(KEY, JSON.stringify(logg)); } catch { /* fullt minne: loggen lever kvar i minnet */ }
  subs.forEach((f) => f());
}
