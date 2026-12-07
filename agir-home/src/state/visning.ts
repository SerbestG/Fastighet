import { fjarrEnhet, type AppState } from './store';

/** Lika länge som appen väntar på ett lås: sedan gäller det senast bekräftade läget. */
const VANTA_MS = 90000;

/**
 * Har appen bett en riktig enhet om något som den ännu inte har bekräftat?
 * Då visas inte det begärda läget som enhetens läge, utan att appen väntar.
 * Bara visning: ändrar inget i hur kommandon skickas eller godkänns.
 */
export function vantarPa(id: string, s: AppState): boolean {
  if (!fjarrEnhet(id, s)) return false;
  const m = s.moln[id];
  if (!m) return true;
  return !!m.requested && Date.now() - m.requestedAt < VANTA_MS;
}

/** Väntar appen på någon av enheterna? */
export const vantarPaNagon = (ids: string[], s: AppState) => ids.some((id) => vantarPa(id, s));
