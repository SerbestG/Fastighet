import { useEffect, useState } from 'react';
import { Header, Link } from '../components/ui';
import { sb, useCloud } from '../cloud';

interface Handelse { id: number; camera: string; image: string | null; created_at: string }

const dag = (t: string) => {
  const d = new Date(t), idag = new Date();
  const dagar = Math.round((new Date(idag.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
  return dagar === 0 ? 'Idag' : dagar === 1 ? 'Igår' : d.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' });
};

/** Rörelse som kamerorna sett, med bild. Sparas i 30 dagar. */
export function Kamerahandelser() {
  const c = useCloud();
  const [lista, setLista] = useState<Handelse[] | null>(null);
  const [stor, setStor] = useState<Handelse | null>(null);
  useEffect(() => {
    if (!c.household) return;
    const hh = c.household.id;
    const hamta = () => sb.from('camera_events').select('id, camera, image, created_at').eq('household_id', hh).order('created_at', { ascending: false }).limit(60)
      .then(({ data }) => setLista((data ?? []) as Handelse[]));
    void hamta();
    const ch = sb.channel(`kh-${hh}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'camera_events', filter: `household_id=eq.${hh}` }, () => void hamta()).subscribe();
    return () => { void sb.removeChannel(ch); };
  }, [c.household?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const tabort = async (h: Handelse) => { await sb.from('camera_events').delete().eq('id', h.id); setLista((l) => (l ?? []).filter((x) => x.id !== h.id)); setStor(null); };

  let forraDag = '';
  return (
    <div className="skarm lista-skarm hem4">
      <Header title="Kamerahändelser" backTo="/sakerhet" backLabel="Säkerhet" status="Rörelse som kamerorna sett · sparas 30 dagar" />
      {!c.household ? <p className="fotnot">Logga in under <Link to="/konto">Konto</Link> för att se kamerahändelser.</p>
        : lista === null ? <p className="fotnot">Hämtar …</p>
          : !lista.length ? <p className="fotnot">Inga händelser än. Slå på "Larma vid rörelse" på en kameratelefon.</p>
            : (
              <div className="kh-lista">
                {lista.map((h) => {
                  const rubrik = dag(h.created_at) !== forraDag ? (forraDag = dag(h.created_at)) : null;
                  return (
                    <div key={h.id}>
                      {rubrik && <p className="sektion-rubrik" style={{ padding: '18px 0 8px' }}>{rubrik}</p>}
                      <button className="kh-rad" onClick={() => setStor(h)}>
                        {h.image ? <img src={h.image} alt={`Rörelse i ${h.camera}`} /> : <span className="kh-tom" />}
                        <span className="kh-text"><b>Rörelse · {h.camera}</b><span>{new Date(h.created_at).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })}</span></span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
      {stor && (
        <div className="kamera in" role="dialog" aria-modal="true" aria-label={`Rörelse i ${stor.camera}`}>
          <div className="kamera-bild">{stor.image && <img className="kamera-media" src={stor.image} alt={`Rörelse i ${stor.camera}`} />}
            <span className="kamera-live">{stor.camera}</span>
            <span className="kamera-tid">{new Date(stor.created_at).toLocaleString('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></div>
          <div className="kamera-knappar">
            <button className="pill tryck" onClick={() => void tabort(stor)}>Ta bort</button>
            <button className="pill tryck is-on" onClick={() => setStor(null)}>Stäng</button>
          </div>
        </div>
      )}
    </div>
  );
}
