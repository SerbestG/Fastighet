/** Startar energimätningen: varje minut läggs husets effekt till i loggen (uppmätt och uppskattat var för sig). */
import { useSyncExternalStore } from 'react';
import { getState } from '../state/store';
import { effektDelad, priceHours } from '../state/derived';
import { getLogg, registrera, subscribeLogg } from './logg';

export * from './engine';
export { getLogg } from './logg';

function matt() {
  const s = getState();
  const { uppmatt, uppskattat } = effektDelad(s);
  const ph = priceHours();
  registrera(Date.now(), { kwUppmatt: uppmatt, kwUppskattat: uppskattat, pris: ph.today[new Date().getHours()], spot: ph.live });
}

let startad = false;
export function startEnergi() {
  if (startad) return;
  startad = true;
  matt();
  window.setInterval(matt, 60000);
  // Tillbaka i appen: räkna inte tiden den var stängd, börja om från nu.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') matt(); });
}

export const useEnergiLogg = () => useSyncExternalStore(subscribeLogg, getLogg);
