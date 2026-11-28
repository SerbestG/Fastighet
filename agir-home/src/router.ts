import { useSyncExternalStore } from 'react';

const subs = new Set<() => void>();
/** Vägarna vi har passerat i den här sessionen – så att "‹ Tillbaka" och telefonens bakåtknapp går samma väg. */
const stack: string[] = [location.pathname];
const notify = () => subs.forEach((f) => f());

window.addEventListener('popstate', () => {
  const i = stack.lastIndexOf(location.pathname);
  if (i >= 0) stack.length = i + 1;
  else stack.push(location.pathname);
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

/** Navigerar med en mjuk övertoning där webbläsaren stödjer det. */
export function go(path: string, opts: { replace?: boolean; back?: boolean } = {}) {
  if (path === location.pathname + location.search) return;
  transition(opts.back ? 'back' : 'fwd', () => {
    const p = path.split('?')[0];
    if (opts.replace) { history.replaceState({}, '', path); stack[stack.length - 1] = p; }
    else { history.pushState({}, '', path); stack.push(p); }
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
      addEventListener('popstate', () => res(), { once: true });
      history.back();
    }));
  } else go(target, { back: true, replace: true });
}

export function usePath() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => location.pathname);
}
