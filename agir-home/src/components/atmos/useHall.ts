import { useRef } from 'react';

/**
 * Ett gestspråk i hela appen: tryck gör det vanligaste (tänd/släck, lås), håll in öppnar detaljerna.
 * Returnerar händelser att sprida på knappen. Ett långt tryck sväljer det klick som följer.
 */
export function useHall(onTryck: () => void, onHall?: () => void, ms = 520) {
  const timer = useRef<number>();
  const lang = useRef(false);
  if (!onHall) return { onClick: onTryck };
  const avbryt = () => window.clearTimeout(timer.current);
  return {
    onClick: () => { if (lang.current) { lang.current = false; return; } onTryck(); },
    onPointerDown: () => { lang.current = false; timer.current = window.setTimeout(() => { lang.current = true; navigator.vibrate?.(8); onHall(); }, ms); },
    onPointerUp: avbryt,
    onPointerLeave: avbryt,
    onPointerCancel: avbryt,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
  };
}

/** Namn för delade element mellan vyer (View Transitions): samma rum får samma namn i Hem, Rum och rummet. */
export const delat = (namn: string) => ({ viewTransitionName: namn } as Record<string, string>);
