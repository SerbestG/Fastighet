import { useEffect, useRef, useState } from 'react';
import { Header, Link, Switch } from '../components/ui';
import { useCloud } from '../cloud';
import { startSandare, type Sandare } from '../cloud/kamera';

/** Använd den här telefonen som kamera: livebild till alla i hushållet, direkt mellan telefonerna. */
export function Kamera() {
  const c = useCloud();
  const [namn, setNamn] = useState(() => { try { return localStorage.getItem('agir.kameranamn') ?? 'Kontoret'; } catch { return 'Kontoret'; } });
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [s, setS] = useState<Sandare | null>(null);
  const [tittar, setTittar] = useState(0);
  const [fel, setFel] = useState<string | null>(null);
  const [vantar, setVantar] = useState(false);
  const [larm, setLarm] = useState(false);
  const [larmat, setLarmat] = useState<number | null>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => () => s?.stop(), [s]);
  useEffect(() => { if (video.current && s) { video.current.srcObject = s.stream; void video.current.play().catch(() => {}); } }, [s]);

  const starta = async () => {
    setFel(null); setVantar(true);
    try {
      try { localStorage.setItem('agir.kameranamn', namn); } catch { /* ingen lagring */ }
      const ny = await startSandare(namn.trim() || 'Kamera', setTittar, facing, () => setLarmat(Date.now()));
      ny.setLarm(larm);
      setS(ny);
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      setFel(/Permission|NotAllowed/i.test(m) ? 'Appen fick inte använda kameran. Tillåt kameran i webbläsarens inställningar och försök igen.'
        : /NotFound|Requested device/i.test(m) ? 'Hittade ingen kamera i den här enheten.'
          : m || 'Kameran gick inte att starta.');
    } finally { setVantar(false); }
  };
  const stoppa = () => { s?.stop(); setS(null); setTittar(0); };

  return (
    <div className="skarm lista-skarm hem4">
      <Header title="Telefonen som kamera" status={s ? `Sänder · ${tittar} ${tittar === 1 ? 'tittar' : 'tittar'} just nu` : 'Livebild till alla i hushållet'} />
      {!c.household ? (
        <div className="konto-block">
          <p className="konto-text">Logga in och gå med i hushållet först. Bilden går bara till de som är med i samma hem.</p>
          <Link to="/konto" className="knapp-fylld" style={{ textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Till Konto</Link>
        </div>
      ) : (
        <div className="konto-block">
          <div className="kamera-forhand">
            {s ? <video ref={video} playsInline muted autoPlay /> : <span>Ingen bild än</span>}
            {s && <span className="kamera-live"><span className="rec" aria-hidden="true" />LIVE · {namn}</span>}
          </div>
          {!s && (
            <>
              <label className="falt-etikett" htmlFor="kamnamn">Var står kameran?</label>
              <input id="kamnamn" className="stor-input liten" value={namn} maxLength={30} onChange={(e) => setNamn(e.target.value)} placeholder="T.ex. Kontoret, Entrén" />
              <div className="hem4-scener konto-flikar" role="group" aria-label="Vilken kamera">
                <button type="button" className={'scenknapp' + (facing === 'environment' ? ' is-on' : '')} aria-pressed={facing === 'environment'} onClick={() => setFacing('environment')}>Bakre kameran</button>
                <button type="button" className={'scenknapp' + (facing === 'user' ? ' is-on' : '')} aria-pressed={facing === 'user'} onClick={() => setFacing('user')}>Främre kameran</button>
              </div>
            </>
          )}
          <div className="linjer topp-luft" style={{ margin: 0 }}>
            <div className="linje">
              <span className="linje-main statisk"><span className="linje-namn">Larma vid rörelse</span><span className="linje-status">{larm ? (larmat ? `Senast ${new Date(larmat).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })}` : 'Bevakar') : 'Av'}</span></span>
              <Switch on={larm} label="Larma vid rörelse" onToggle={() => { const n = !larm; setLarm(n); s?.setLarm(n); }} />
            </div>
          </div>
          {larm && <p className="fotnot inline">Ser kameran rörelse sparas en bild och alla i hushållet får en notis. Högst en gång i minuten.</p>}
          {fel && <p className="konto-fel" role="alert">{fel}</p>}
          {s ? <button className="knapp-linje bred" onClick={stoppa}>Sluta sända</button>
            : <button className="knapp-fylld" disabled={vantar} onClick={() => void starta()}>{vantar ? 'Startar …' : 'Börja sända'}</button>}
          <Link to="/kamerahandelser" className="textknapp" style={{ alignSelf: 'flex-start' }}>Se kamerahändelser</Link>
          <p className="fotnot inline">Bilden går direkt mellan telefonerna och sparas ingenstans. Ställ telefonen i laddaren – skärmen hålls tänd medan den sänder. Fungerar bäst när telefonerna är på samma wifi.</p>
        </div>
      )}
    </div>
  );
}
