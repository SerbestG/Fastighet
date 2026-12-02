import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCloud } from '../cloud';
import { lyssnaPaRing, plingPlong, type Ringning } from '../cloud/dorr';
import { go, query } from '../router';
import { can, getState } from '../state/store';
import { CameraLive } from './DeviceSheet';

/** Lyssnar efter ringklockan i hela appen. Visar vem som ringer och låter en svara med bild och ljud. */
export function Ringklocka() {
  const c = useCloud();
  const [ring, setRing] = useState<Ringning | null>(null);
  const [svarar, setSvarar] = useState<string | null>(null);
  const [annan, setAnnan] = useState<string | null>(null);
  const lyss = useRef<Awaited<ReturnType<typeof lyssnaPaRing>> | null>(null);

  // Öppnad från en push-notis: /?ring=<kamera>
  useEffect(() => {
    const q = query('ring');
    if (q && c.household && can('kamera')) { setSvarar(q); go('/', { replace: true }); }
  }, [c.household?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!c.household) return;
    let stopp = false;
    lyssnaPaRing(
      (r) => { setAnnan(null); setRing(r); plingPlong(); },
      (camId, vem) => { setRing((r) => (r && r.camId === camId ? null : r)); setAnnan(vem); window.setTimeout(() => setAnnan(null), 4000); },
    ).then((l) => { if (stopp) l.stop(); else lyss.current = l; }).catch(() => {});
    return () => { stopp = true; lyss.current?.stop(); lyss.current = null; };
  }, [c.household?.id]);

  // En ringning som ingen svarat på slutar visas efter en minut.
  useEffect(() => { if (!ring) return; const t = window.setTimeout(() => setRing(null), 60_000); return () => window.clearTimeout(t); }, [ring]);

  const svara = () => {
    if (!ring) return;
    lyss.current?.svara(ring.camId, getState().ownerName || 'Någon');
    setSvarar(ring.camId); setRing(null);
  };

  return createPortal(
    <>
      {ring && !svarar && (
        <div className="ring-bakgrund" role="alertdialog" aria-modal="true" aria-labelledby="ring-titel">
          <div className="ring-ruta">
            <span className="ring-puls" aria-hidden="true" />
            <span className="hem4-rad">Ringklockan</span>
            <h2 id="ring-titel">Det ringer på · {ring.name}</h2>
            <div className="ring-knappar">
              <button className="knapp-linje" onClick={() => setRing(null)}>Inte nu</button>
              {can('kamera') ? <button className="knapp-fylld" onClick={svara} autoFocus>Svara</button> : <span className="fotnot inline">Du har inte behörighet att se kamerorna.</span>}
            </div>
          </div>
        </div>
      )}
      {annan && !svarar && <div className="ring-info" role="status">{annan} svarade på dörren</div>}
      {svarar && <CameraLive name="Dörren" startCam={svarar} autoPrata onClose={() => setSvarar(null)} />}
    </>,
    document.body,
  );
}
