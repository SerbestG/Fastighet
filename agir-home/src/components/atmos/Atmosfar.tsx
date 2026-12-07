import { useEffect, useState } from 'react';
import { isLightLike } from '../../home/model';
import { allPlacements, sunTime, useApp, type AppState } from '../../state/store';
import { vantarPa } from '../../state/visning';
import { atmosfar, type Atmosfar as AtmosfarLage } from '../../state/atmosfar';

/** Husets atmosfär just nu, ur bekräftat läge. Räknas om när läget ändras och varje minut. */
export function lasAtmosfar(s: AppState, nu = new Date()): AtmosfarLage {
  const ljus = allPlacements(s).filter(isLightLike);
  const tanda = ljus.filter((p) => s.devices[p.id]?.on && !vantarPa(p.id, s)).length;
  return atmosfar({ nu, soluppgang: sunTime('sunrise', nu), solnedgang: sunTime('sunset', nu), tanda, lampor: ljus.length, larm: s.alarm, priser: s.prices.today });
}

export function useAtmosfar(): AtmosfarLage {
  const s = useApp((x) => x);
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setTick((x) => x + 1), 60000); return () => window.clearInterval(t); }, []);
  void tick;
  return lasAtmosfar(s);
}

/**
 * Bakgrunden: himmel efter solen, varmt ljus efter hur många lampor som lyser,
 * en sval ton när huset är larmat. Ligger fast bakom allt och rör sig bara långsamt.
 */
export function AtmosfarLager() {
  const a = useAtmosfar();
  useEffect(() => {
    const r = document.documentElement;
    r.dataset.fas = a.fas;
    r.dataset.larmat = a.larmat ? '1' : '0';
    r.dataset.pris = a.pris;
    r.style.setProperty('--at-ljus', String(a.ljus));
    r.style.setProperty('--at-dag', String(a.dagsljus));
  }, [a.fas, a.larmat, a.pris, a.ljus, a.dagsljus]);
  return (
    <div className="at-atmos" aria-hidden="true">
      <span className="at-himmel" />
      <span className="at-sol" />
      <span className="at-varme" />
      <span className="at-larm" />
    </div>
  );
}
