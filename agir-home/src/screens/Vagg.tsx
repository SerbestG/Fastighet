import { useEffect, useState } from 'react';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icon';
import { ROOMS, isLightLike } from '../home/model';
import { go } from '../router';
import { allPlacements, applyScene, homeScenes, sceneById, setAlarm, setDevice, setMany, setVaggLage, useApp } from '../state/store';
import { effektDelad, fmtKw, fmtNum, fmtTemp, indoorTemp, priceNow } from '../state/derived';
import { RumsRuta, SnabbRuta } from './Hem';

type WakeLock = { release: () => Promise<void> };

/**
 * Agir Wall: väggskärmen. Byggd för en surfplatta som sitter på väggen och alltid är på –
 * klockan, läget i huset, scenerna och rummen. Varje knapp gör samma sak som i appen.
 */
export function Vagg() {
  const s = useApp((x) => x);
  const [nu, setNu] = useState(() => new Date());
  const [vaken, setVaken] = useState<boolean | null>(null);
  useEffect(() => { const t = window.setInterval(() => setNu(new Date()), 15000); return () => window.clearInterval(t); }, []);
  // Väggskärmen sitter där vem som helst når den: servern låter den aldrig låsa upp eller larma av.
  useEffect(() => { setVaggLage(true); return () => setVaggLage(false); }, []);

  // Håll skärmen tänd så länge väggskärmen är öppen (där webbläsaren tillåter det).
  useEffect(() => {
    let lock: WakeLock | null = null, borta = false;
    const be = async () => {
      try {
        const wl = (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<WakeLock> } }).wakeLock;
        if (!wl) { setVaken(false); return; }
        lock = await wl.request('screen'); if (borta) { void lock.release(); return; } setVaken(true);
      } catch { setVaken(false); }
    };
    void be();
    const syns = () => { if (document.visibilityState === 'visible') void be(); };
    document.addEventListener('visibilitychange', syns);
    return () => { borta = true; document.removeEventListener('visibilitychange', syns); void lock?.release().catch(() => {}); };
  }, []);

  const P = allPlacements(s);
  const lock = P.find((p) => p.kind === 'lock');
  const locked = lock ? !!s.devices[lock.id]?.on : true;
  const tanda = P.filter((p) => isLightLike(p) && s.devices[p.id]?.on);
  const larmat = s.alarm !== 'off';
  const kw = effektDelad(s);
  const helaMatt = kw.uppskattat === 0 && kw.uppmatt > 0;

  return (
    <div className="vagg">
      <section className="vagg-vanster">
        <div className="vagg-topp">
          <Logo width={72} />
          <button className="vagg-stang tryck" onClick={() => go('/')} aria-label="Stäng väggskärmen"><Icon name="close" size={20} stroke={1.8} /></button>
        </div>
        <div className="vagg-klocka" aria-live="off">
          <b>{nu.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })}</b>
          <span>{(() => { const d = nu.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' }); return d[0].toUpperCase() + d.slice(1); })()}</span>
        </div>
        <dl className="vagg-lage">
          <div><dt>Inne</dt><dd>{fmtTemp(indoorTemp(s))}</dd></div>
          <div><dt>Ute</dt><dd>{s.outdoor !== null ? fmtTemp(s.outdoor) : '–'}</dd></div>
          <div><dt>{helaMatt ? 'Effekt' : 'Effekt, ca'}</dt><dd>{fmtKw(kw.uppmatt + kw.uppskattat)}</dd></div>
          <div><dt>Elpris</dt><dd>{fmtNum(priceNow(), 2)} kr</dd></div>
        </dl>
        <div className="snabbrutor vagg-snabb">
          {lock && <SnabbRuta ikon={locked ? 'lock' : 'unlock'} namn="Ytterdörr" status={locked ? 'Låst' : 'Olåst'} pa={locked} varn={!locked}
            label={locked ? 'Ytterdörren är låst. Tryck för att låsa upp' : 'Ytterdörren är olåst. Tryck för att låsa'} onClick={() => setDevice(lock.id, { on: !locked })} />}
          <SnabbRuta ikon="shield" namn="Larm" status={s.alarm === 'off' ? 'Av' : s.alarm === 'perimeter' ? 'Skalskydd' : 'På'} pa={larmat}
            label={larmat ? 'Larmet är på. Tryck för att stänga av' : 'Larmet är av. Tryck för att larma'} onClick={() => setAlarm(larmat ? 'off' : 'full')} />
          <SnabbRuta ikon="light" namn="Ljus" status={tanda.length ? `${tanda.length} tända` : 'Allt släckt'} pa={tanda.length > 0}
            label={tanda.length ? `${tanda.length} lampor tända. Tryck för att släcka allt` : 'Allt är släckt'}
            onClick={() => { if (tanda.length) setMany(Object.fromEntries(tanda.map((p) => [p.id, { on: false }]))); }} />
        </div>
        <div className="vagg-scener" role="group" aria-label="Scener">
          {homeScenes(s).map((sc) => (
            <button key={sc.id} className={'scenchip' + (s.scene === sc.id ? ' is-on' : '')} aria-pressed={s.scene === sc.id} onClick={() => applyScene(sceneById(sc.id)!)}>
              <span className="scenchip-prick" style={{ background: sc.dot }} aria-hidden="true" />{sc.label}
            </button>
          ))}
        </div>
        {vaken === false && <p className="vagg-not">Den här webbläsaren kan inte hålla skärmen tänd. Stäng av skärmsläckaren i surfplattans inställningar.</p>}
      </section>
      <section className="vagg-rum rumsrutor" aria-label="Rummen">
        {ROOMS.map((r) => <RumsRuta key={r.id} s={s} r={r} />)}
      </section>
    </div>
  );
}
