import { Header } from '../components/ui';
import { Icon } from '../components/Icon';
import { BATTERY_KINDS, FLOORS, isLightLike, KIND_LABEL, ROOMS } from '../home/model';
import { allPlacements, isDemoDevice, setView, useApp } from '../state/store';
import { deviceStatus } from '../state/derived';
import { go } from '../router';

const PRODUCT: Partial<Record<string, string>> = {
  light: 'Agir Dosdimmer D1', heat: 'Agir Termostat T1', blind: 'Agir Jalusi J1', leak: 'Agir Läckagevakt', window: 'Agir Fönstersensor',
};

/** Enheter och rum: allt i hemmet med status, batteri och signal. Tryck för att styra. */
export function Enheter() {
  const s = useApp((x) => x);
  const P = allPlacements(s);
  const battery = P.filter((p) => BATTERY_KINDS.includes(p.kind));
  // Bara värden som enheterna själva rapporterar – inget gissat.
  const real = P.filter((p) => !isDemoDevice(p.id));
  const low = battery.filter((p) => !isDemoDevice(p.id) && typeof s.devices[p.id]?.battery === 'number' && s.devices[p.id]!.battery! < 30);
  const weak = real.filter((p) => typeof s.devices[p.id]?.signal === 'number' && s.devices[p.id]!.signal! < 65);
  const demo = P.length - real.length;

  const active = (id: string) => {
    const p = P.find((x) => x.id === id)!;
    const d = s.devices[id];
    if (!d) return false;
    if (isLightLike(p) || ['relay', 'media'].includes(p.kind) || (p.kind === 'plug')) return d.on;
    return p.kind !== 'button';
  };

  return (
    <div className="skarm lista-skarm">
      <Header title="Enheter och rum" status={`${P.length} enheter i ${ROOMS.length} rum · ${s.online ? 'allt online' : 'offline'}`} backTo="/installningar" backLabel="Inställningar" />

      <div className="enh-sammanfattning">
        <span className="stat"><span className="pill-dot" style={{ background: s.online ? '#2CC56F' : '#E5484D' }} />{s.source || 'Ansluter'} · {s.online ? 'online' : 'offline'}</span>
        <span className="stat">{real.length} riktiga{demo ? ` · ${demo} demo` : ''}</span>
        {low.length > 0 && <span className="stat"><span className="pill-dot" style={{ background: '#F0A030' }} />{low.length} lågt batteri</span>}
      </div>

      <div className="tip in" style={{ marginTop: 14 }}>
        <div className="tip-body upd">
          <Icon name="hub" size={26} color="#C9CACD" />
          <div className="upd-text">
            <span className="upd-titel">{real.length ? 'Riktiga enheter' : 'Demohemmet'}</span>
            <span className="tip-text dim">
              {real.length ? `${real.length} enheter styrs via ${s.source.replace(' + demo', '')}.` : 'Alla enheter här är låtsasenheter så att du kan prova appen.'}
              {demo && real.length ? ` ${demo} är fortfarande demo.` : ''}
              {weak.length ? ` ${weak.length} har svag signal.` : ''}
              {' '}Koppla riktiga enheter under Anslut.
            </span>
          </div>
        </div>
      </div>

      {FLOORS.map((f) => (
        <div key={f.id}>
          <span className="sektion">{f.label}</span>
          {ROOMS.filter((r) => r.floor === f.id).map((r) => {
            const dv = P.filter((p) => p.room === r.id);
            if (!dv.length) return null;
            return (
              <section key={r.id} className="enh-rum" aria-label={r.name}>
                <div className="enh-rum-huvud"><span className="enh-rum-namn">{r.name}</span><span className="rad-sub">{dv.length} enheter</span></div>
                {dv.map((p) => {
                  const d = s.devices[p.id];
                  const isDemo = isDemoDevice(p.id);
                  const bat = !isDemo && BATTERY_KINDS.includes(p.kind) && typeof d?.battery === 'number' ? d.battery : null;
                  const sig = !isDemo && typeof d?.signal === 'number' ? d.signal : null;
                  return (
                    <button key={p.id} className="enh-rad tryck" onClick={() => { setView({ floor: p.floor }); go(`/?enhet=${p.id}`); }}>
                      <span className={'enh-ikon' + (active(p.id) ? ' pa' : '')} aria-hidden="true"><Icon name={p.kind} size={17} stroke={1.8} /></span>
                      <span className="enh-text">
                        <span className="enh-namn">{p.name}</span>
                        <span className="enh-sub">{deviceStatus(p, s)} · {p.product ?? PRODUCT[p.kind] ?? KIND_LABEL[p.kind]}</span>
                      </span>
                      <span className="enh-meta">
                        {isDemo && <span className="dim">Demo</span>}
                        {sig !== null && <span className={sig < 65 ? 'lag' : ''} aria-label={`Signal ${sig} procent`}><Icon name="signal" size={12} stroke={2} />{sig}%</span>}
                        {bat !== null && <span className={bat < 30 ? 'lag' : ''} aria-label={`Batteri ${bat} procent`}><Icon name="battery" size={12} stroke={2} />{bat}%</span>}
                      </span>
                    </button>
                  );
                })}
              </section>
            );
          })}
        </div>
      ))}
      <div style={{ padding: '20px 16px 0' }}>
        <button className="knapp-stor tryck" style={{ width: '100%' }} onClick={() => go('/lagg-till')}>Lägg till enhet</button>
      </div>
    </div>
  );
}
