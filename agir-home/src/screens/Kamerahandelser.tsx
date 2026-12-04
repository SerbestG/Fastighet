import { useEffect, useState } from 'react';
import { Header, Link } from '../components/ui';
import { sb, useCloud } from '../cloud';
import { can } from '../state/store';

interface Handelse { id: number; camera: string; image: string | null; clip: string | null; created_at: string; kind: 'rorelse' | 'ring'; answered_by: string | null }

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
  const [filter, setFilter] = useState<'alla' | 'rorelse' | 'ring' | 'missade'>('alla');
  useEffect(() => {
    if (!c.household) return;
    const hh = c.household.id;
    const hamta = () => sb.from('camera_events').select('id, camera, image, clip, created_at, kind, answered_by').eq('household_id', hh).order('created_at', { ascending: false }).limit(60)
      .then(({ data }) => setLista((data ?? []) as Handelse[]));
    // Städar bort händelser och klipp äldre än 30 dagar.
    const grans = new Date(Date.now() - 30 * 86400000).toISOString();
    void sb.from('camera_events').select('id, clip').eq('household_id', hh).lt('created_at', grans).then(async ({ data }) => {
      const gamla = data ?? [];
      const klipp = gamla.map((x) => x.clip).filter(Boolean) as string[];
      if (klipp.length) await sb.storage.from('kameraklipp').remove(klipp);
      if (gamla.length) await sb.from('camera_events').delete().in('id', gamla.map((x) => x.id));
    });
    void hamta();
    const ch = sb.channel(`kh-${hh}`).on('postgres_changes', { event: '*', schema: 'public', table: 'camera_events', filter: `household_id=eq.${hh}` }, () => void hamta()).subscribe();
    return () => { void sb.removeChannel(ch); };
  }, [c.household?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [klippUrl, setKlippUrl] = useState<string | null>(null);
  useEffect(() => {
    setKlippUrl(null);
    if (stor?.clip) void sb.storage.from('kameraklipp').createSignedUrl(stor.clip, 3600).then(({ data }) => setKlippUrl(data?.signedUrl ?? null));
  }, [stor?.id, stor?.clip]);
  const tabort = async (h: Handelse) => { if (h.clip) await sb.storage.from('kameraklipp').remove([h.clip]); await sb.from('camera_events').delete().eq('id', h.id); setLista((l) => (l ?? []).filter((x) => x.id !== h.id)); setStor(null); };

  let forraDag = '';
  return (
    <div className="skarm lista-skarm hem4">
      <Header title="Kamerahändelser" backTo="/sakerhet" backLabel="Säkerhet" status="Rörelse och ringningar · sparas 30 dagar" />
      {!c.household ? <p className="fotnot">Logga in under <Link to="/konto">Konto</Link> för att se kamerahändelser.</p>
        : !can('kamera') ? <p className="fotnot">Du har inte behörighet att se kamerorna. Ägaren kan ändra det under Behörigheter.</p>
        : lista === null ? <p className="fotnot">Hämtar …</p>
          : !lista.length ? <p className="fotnot">Inga händelser än. Slå på "Larma vid rörelse" eller Ringklocka på en kameratelefon.</p>
            : (
              <div className="kh-lista">
                <div className="hem4-scener" role="group" aria-label="Visa" style={{ padding: '4px 0 6px' }}>
                  {([['alla', 'Alla'], ['rorelse', 'Rörelse'], ['ring', 'Ringningar'], ['missade', `Missade${lista.filter((x) => x.kind === 'ring' && !x.answered_by).length ? ` (${lista.filter((x) => x.kind === 'ring' && !x.answered_by).length})` : ''}`]] as const).map(([k, l]) => (
                    <button key={k} className={'scenknapp' + (filter === k ? ' is-on' : '')} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
                  ))}
                </div>
                {lista.filter((h) => filter === 'alla' || (filter === 'missade' ? h.kind === 'ring' && !h.answered_by : h.kind === filter)).map((h) => {
                  const rubrik = dag(h.created_at) !== forraDag ? (forraDag = dag(h.created_at)) : null;
                  return (
                    <div key={h.id}>
                      {rubrik && <p className="sektion-rubrik" style={{ padding: '18px 0 8px' }}>{rubrik}</p>}
                      <button className="kh-rad" onClick={() => setStor(h)}>
                        {h.image ? <img src={h.image} alt={`Rörelse i ${h.camera}`} /> : <span className="kh-tom" />}
                        <span className="kh-text"><b>{h.kind === 'ring' ? `Ringde på · ${h.camera}` : `Rörelse · ${h.camera}`}{h.kind === 'ring' && <em className={h.answered_by ? 'kh-svar' : 'kh-missad'}>{h.answered_by ? ` · ${h.answered_by} svarade` : ' · Missad'}</em>}</b><span>{new Date(h.created_at).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })}{h.clip ? ' · klipp 10 s' : ''}</span></span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
      {stor && (
        <div className="kamera in" role="dialog" aria-modal="true" aria-label={`Rörelse i ${stor.camera}`}>
          <div className="kamera-bild">
            {klippUrl ? <video className="kamera-media" src={klippUrl} controls autoPlay playsInline muted poster={stor.image ?? undefined} />
              : stor.image && <img className="kamera-media" src={stor.image} alt={`Rörelse i ${stor.camera}`} />}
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
