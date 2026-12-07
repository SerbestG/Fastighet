import { useSyncExternalStore } from 'react';
import type { OrbLage } from '../components/atmos/AgirOrb';

/**
 * Agirs närvaro i appen: arket som orben i mitten öppnar, och orbens läge.
 * Orben säger bara "uppmärksam" när det finns något brådskande på riktigt (läcka, olåst dörr),
 * annars andas den lugnt. Den hittar aldrig på något att säga.
 */
type Ark = { open: boolean; lyssna: boolean; n: number };
let ark: Ark = { open: false, lyssna: false, n: 0 };
const subs = new Set<() => void>();
const meddela = () => subs.forEach((f) => f());

export function oppnaAgir(opt: { lyssna?: boolean } = {}) { ark = { open: true, lyssna: !!opt.lyssna, n: ark.n + 1 }; meddela(); }
export function stangAgir() { if (!ark.open) return; ark = { ...ark, open: false, lyssna: false }; meddela(); }
export const useAgirArk = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => ark);

export function orbLage({ bradskande, lyssnar }: { bradskande: boolean; lyssnar?: boolean }): OrbLage {
  if (lyssnar) return 'lyssnar';
  return bradskande ? 'uppmarksam' : 'lugn';
}

/** Vilket rum användaren tittar på, så att Agir kan föreslå rätt saker. */
export function rumIKontext(path: string, search: string): string | null {
  if (path !== '/rum') return null;
  return new URLSearchParams(search).get('id');
}

export type Sammanhang = 'hem' | 'rum' | 'energi' | 'sakerhet' | 'klimat';
export function sammanhang(path: string): Sammanhang {
  if (path === '/rum') return 'rum';
  if (path === '/energi') return 'energi';
  if (path === '/sakerhet') return 'sakerhet';
  if (path === '/klimat') return 'klimat';
  return 'hem';
}

/** Förslag som går att säga till Agir i just det här sammanhanget. Bara sådant som intents förstår. */
export function forslagFor(ctx: Sammanhang, rumDef: string | null, standard: string[]): string[] {
  if (ctx === 'rum' && rumDef) return [`Tänd i ${rumDef}`, `Släck i ${rumDef}`, 'Gör det mysigt', 'Godnatt'];
  if (ctx === 'energi') return ['Vad kostar elen?', 'Gör det mysigt', 'Jag går nu'];
  if (ctx === 'sakerhet') return ['Lås dörren', 'Larma', 'Jag går nu', 'Godnatt'];
  return standard;
}
