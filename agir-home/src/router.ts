import { useSyncExternalStore } from 'react';

/**
 * Två lägen:
 *  - vanliga sökvägar (/meny) – Vercel och installerad app
 *  - #-namn (#meny) – när appen körs inbäddad, t.ex. som förhandsvisning på claude.ai (VITE_ROUTER=hash)
 */
const HASH = import.meta.env.VITE_ROUTER === 'hash';

const current = () => (HASH ? '/' + location.hash.replace(/^#/, '') : location.pathname).replace(/^\/$/, '/') || '/';
let memQuery = new URLSearchParams(HASH ? '' : location.search);

const subs = new Set<() => void>();
/** Vägarna vi har passerat i den här sessionen – så att "‹ Tillbaka" och telefonens bakåtknapp går samma väg. */
const stack: string[] = [current()];
const notify = () => subs.forEach((f) => f());

let replacing = false;
window.addEventListener(HASH ? 'hashchange' : 'popstate', () => {
  const p = current();
  if (replacing) { replacing = false; stack[stack.length - 1] = p; notify(); return; }
  const i = stack.lastIndexOf(p);
  if (i >= 0) stack.length = i + 1;
  else stack.push(p);
  if (!HASH) memQuery = new URLSearchParams(location.search);
  notify();
});

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
type VT = { startViewTransition?: (cb: () => void | Promise<void>) => unknown };

function transition(dir: 'fwd' | 'back', run: () => void | Promise<void>) {
  document.documentElement.dataset.nav = dir;
  const doc = document as unknown as VT;
  if (doc.startViewTransition && !reduced()) doc.startViewTransition(run);
  else void run();
}

/** Läser en parameter som skickades med vid navigeringen, t.ex. enhet i /kontroller?enhet=l1. */
export const query = (key: string) => memQuery.get(key);

/** Navigerar med en mjuk övertoning där webbläsaren stödjer det. */
export function go(path: string, opts: { replace?: boolean; back?: boolean } = {}) {
  const [p, q = ''] = path.split('?');
  if (p === current() && q === memQuery.toString()) return;
  transition(opts.back ? 'back' : 'fwd', () => {
    memQuery = new URLSearchParams(q);
    if (HASH) {
      // Inbäddat: bara #-namn (pushState kan vara spärrat i en inbäddad ram). hashchange sköter resten.
      const h = p === '/' ? '' : p.slice(1);
      window.scrollTo(0, 0);
      if (p === current()) { notify(); return; }
      if (opts.replace) { replacing = true; location.replace('#' + h); } else location.hash = h;
      return;
    }
    if (opts.replace) history.replaceState({}, '', path);
    else history.pushState({}, '', path);
    if (opts.replace) stack[stack.length - 1] = p; else stack.push(p);
    notify();
    window.scrollTo(0, 0);
  });
}

/**
 * "‹ Villa Agir": går tillbaka i historiken om föregående sida är målet,
 * annars byts sidan ut – så att telefonens bakåtknapp aldrig tar en tillbaka till sidan man just lämnade.
 */
export function back(target = '/') {
  if (stack.length > 1 && stack[stack.length - 2] === target) {
    transition('back', () => new Promise<void>((res) => {
      addEventListener(HASH ? 'hashchange' : 'popstate', () => res(), { once: true });
      history.back();
    }));
  } else go(target, { back: true, replace: true });
}

/** Startar om appen på en viss sida (efter att ha bytt enhetskälla). */
export function reloadTo(path: string) {
  if (HASH) { location.replace('#' + (path === '/' ? '' : path.slice(1))); location.reload(); }
  else location.assign(path);
}

export function usePath() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, current);
}
