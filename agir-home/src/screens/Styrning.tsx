import { useState } from 'react';
import { Header, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { toast } from '../components/toast';
import { Dimmer, Kraft, TonKnapp } from '../components/Ljus';
import type { DeviceState } from '../devices/types';
import { isLightLike, ROOMS, roomById, type Placement } from '../home/model';
import { roomPhoto } from '../home/photos';
import { HOME_SCENES, type Scene } from '../home/scenes';
import { back, go, query } from '../router';
import {
  actionLabel, allPlacements, applyScene, bindButton, buttonBinding, deleteScene, deleteSchedule, homeScenes, pressButtonAs, sceneById,
  sunTime, toggleSchedule, upsertScene, upsertSchedule, useApp, type ButtonBinding, type Schedule,
} from '../state/store';

/* ================= Scener ================= */

const sceneDevices = (p: Placement) => isLightLike(p) || p.kind === 'blind' || p.kind === 'media' || p.kind === 'relay';

function sceneSummary(sc: Scene) {
  const n = Object.keys(sc.patches).length;
  const on = Object.values(sc.patches).filter((x) => x.on).length;
  return `${n} ${n === 1 ? 'enhet' : 'enheter'}${on ? ` · ${on} tänds` : ''}${sc.offOthers ? ' · släcker resten' : ''}`;
}

export function Scener() {
  const s = useApp((x) => x);
  const list = homeScenes(s);
  return (
    <div className="skarm lista-skarm hem4">
      <Header title="Scener" backTo="/automation" backLabel="Automation" status="Ett tryck – flera lampor rätt på en gång" />
      <div className="linjer">
        {list.map((sc) => (
          <div key={sc.id} className="linje">
            <button className="linje-main" onClick={() => go(`/scen?id=${sc.id}`)} aria-label={`Ändra ${sc.label}`}>
              <span className="linje-namn">{sc.label}</span>
              <span className="linje-status">{sceneSummary(sc)}</span>
            </button>
            <button className={'textknapp' + (s.scene === sc.id ? ' stark' : '')} onClick={() => { applyScene(sc); toast(sc.say); }}>{s.scene === sc.id ? 'På' : 'Kör'}</button>
          </div>
        ))}
        <button className="linje linje-lank" onClick={() => go('/scen?id=ny')}>
          <span className="linje-namn plus-rad"><Icon name="plus" size={16} stroke={2} />Ny scen</span>
        </button>
      </div>
    </div>
  );
}

/** Ställ in en scen: välj enheter per rum och hur de ska stå. Ändringarna syns inte i huset förrän du testar eller kör scenen. */
export function ScenEditor() {
  const s = useApp((x) => x);
  const qid = query('id') ?? 'ny';
  const orig = qid === 'ny' ? null : sceneById(qid) ?? null;
  const [name, setName] = useState(orig?.label ?? '');
  const [offOthers, setOffOthers] = useState(!!orig?.offOthers);
  const [patches, setPatches] = useState<Record<string, Partial<DeviceState>>>(() => {
    if (orig) return { ...orig.patches };
    // Ny scen: börja från hur det lyser just nu.
    return Object.fromEntries(allPlacements(s).filter((p) => isLightLike(p) && s.devices[p.id]?.on)
      .map((p) => [p.id, { on: true, value: s.devices[p.id].value, ...(s.devices[p.id].tone ? { tone: s.devices[p.id].tone } : {}) }]));
  });
  const [open, setOpen] = useState<string | null>(null);
  const cands = allPlacements(s).filter(sceneDevices);
  const builtIn = HOME_SCENES.some((x) => x.id === qid);
  const edited = builtIn && s.customScenes.some((x) => x.id === qid);
  const ok = name.trim().length > 0 && Object.keys(patches).length > 0;

  const include = (p: Placement) => setPatches((x) => {
    const n = { ...x };
    if (n[p.id]) delete n[p.id];
    else n[p.id] = isLightLike(p) ? { on: true, value: s.devices[p.id]?.value || 70 } : p.kind === 'blind' ? { on: true, value: 0 } : { on: true };
    return n;
  });
  const patch = (id: string, v: Partial<DeviceState>) => setPatches((x) => ({ ...x, [id]: { ...x[id], ...v } }));
  const build = (): Scene => ({
    id: orig?.id ?? `s${Date.now().toString(36)}`, label: name.trim(), dot: orig?.dot ?? '#E8462F', patches,
    ...(orig?.alarm ? { alarm: orig.alarm } : {}), offOthers, say: orig?.say && orig.label === name.trim() ? orig.say : `Scenen ${name.trim()} är på.`,
  });

  return (
    <div className="skarm lista-skarm hem4 editor">
      <Header title={orig ? 'Ändra scen' : 'Ny scen'} backTo="/scener" backLabel="Scener" status={`${Object.keys(patches).length} enheter valda`} />
      <div className="falt">
        <input className="stor-input" value={name} onChange={(e) => setName(e.target.value.slice(0, 24))} placeholder="Namn, t.ex. Filmkväll" aria-label="Scenens namn" />
      </div>
      <p className="fotnot">Välj de enheter som ska vara med och hur de ska stå.</p>

      {ROOMS.map((r) => {
        const dv = cands.filter((p) => p.room === r.id);
        if (!dv.length) return null;
        const n = dv.filter((p) => patches[p.id]).length;
        const isOpen = open === r.id || (open === null && n > 0);
        return (
          <section key={r.id} className="scen-rum">
            <button className="scen-rum-huvud" onClick={() => setOpen(isOpen ? '' : r.id)} aria-expanded={isOpen}
              style={roomPhoto(s.photos, r.id) ? { backgroundImage: `linear-gradient(90deg, rgba(10,10,10,0.85), rgba(10,10,10,0.35)), url(${roomPhoto(s.photos, r.id)})` } : undefined}>
              <span className="scen-rum-namn">{r.name}</span>
              <span className="scen-rum-antal">{n ? `${n} av ${dv.length}` : 'Inte med'}<Icon name="chevron" size={14} stroke={1.8} className={isOpen ? 'vrid' : ''} /></span>
            </button>
            {isOpen && dv.map((p) => {
              const pt = patches[p.id];
              return (
                <div key={p.id} className={'scen-enhet' + (pt ? ' med' : '')}>
                  <button className="scen-val" onClick={() => include(p)} role="checkbox" aria-checked={!!pt} aria-label={`${p.name} med i scenen`}>
                    <span className="bock">{pt && <Icon name="check" size={14} stroke={2.6} />}</span>
                    <span className="scen-enhet-namn">{p.name}</span>
                    <span className="scen-enhet-varde">{!pt ? '' : !pt.on ? 'Av' : isLightLike(p) || p.kind === 'blind' ? `${pt.value ?? 0} %` : 'På'}</span>
                  </button>
                  {pt && (isLightLike(p) ? (
                    <div className="enhetskort-reglage">
                      <Kraft on={!!pt.on} size={36} label={`${p.name} ${pt.on ? 'av' : 'på'} i scenen`} onClick={() => patch(p.id, { on: !pt.on, value: pt.value || 70 })} />
                      <Dimmer value={pt.value ?? 70} on={!!pt.on} tone={pt.tone} label={`${p.name} i scenen`} onChange={(v) => patch(p.id, { on: true, value: v })} />
                      {(p.kind === 'light' || p.kind === 'strip') && <TonKnapp tone={pt.tone} label={`Ton ${p.name}`} onPick={(t) => patch(p.id, { tone: t })} />}
                    </div>
                  ) : p.kind === 'blind' ? (
                    <div className="enhetskort-reglage"><Dimmer value={pt.value ?? 0} on min={0} label={`${p.name} i scenen`} onChange={(v) => patch(p.id, { on: true, value: v })} /></div>
                  ) : (
                    <div className="enhetskort-reglage"><span className="fotnot inline">{pt.on ? 'Slås på' : 'Stängs av'}</span><Switch on={!!pt.on} label={`${p.name} i scenen`} onToggle={() => patch(p.id, { on: !pt.on })} /></div>
                  ))}
                </div>
              );
            })}
          </section>
        );
      })}

      <div className="linjer topp-luft">
        <div className="linje">
          <span className="linje-main statisk"><span className="linje-namn">Släck allt annat ljus</span></span>
          <Switch on={offOthers} label="Släck allt annat ljus" onToggle={() => setOffOthers(!offOthers)} />
        </div>
      </div>

      <div className="knapprad">
        <button className="knapp-linje" disabled={!ok} onClick={() => { applyScene(build()); toast('Så här ser scenen ut. Spara om du är nöjd.'); }}>Testa</button>
        <button className="knapp-fylld" disabled={!ok} onClick={() => { upsertScene(build()); toast(`${name.trim()} är sparad.`); back('/scener'); }}>{ok ? 'Spara' : 'Namn och minst en enhet'}</button>
      </div>
      {orig && !builtIn && (
        <button className="textknapp farlig" onClick={() => { deleteScene(orig.id); back('/scener'); }}>Ta bort scenen</button>
      )}
      {edited && (
        <button className="textknapp" onClick={() => { deleteScene(qid); back('/scener'); toast('Scenen är återställd.'); }}>Återställ till Agirs original</button>
      )}
    </div>
  );
}

/* ================= Schema ================= */

const DAYS = [[1, 'M'], [2, 'T'], [3, 'O'], [4, 'T'], [5, 'F'], [6, 'L'], [0, 'S']] as const;
const daysLabel = (d: number[]) => d.length === 7 ? 'Varje dag' : d.length === 5 && !d.includes(0) && !d.includes(6) ? 'Vardagar' : d.length === 2 && d.includes(0) && d.includes(6) ? 'Helger' : DAYS.filter(([n]) => d.includes(n)).map(([, l]) => l).join(' ');
const whenLabel = (w: string) => !w ? 'Aldrig' : w === 'sunset' ? `Solnedgång (${sunTime('sunset')})` : w === 'sunrise' ? `Soluppgång (${sunTime('sunrise')})` : w.slice(5);

export function Scheman() {
  const s = useApp((x) => x);
  const P = allPlacements(s);
  return (
    <div className="skarm lista-skarm hem4">
      <Header title="Schema" backTo="/automation" backLabel="Automation" status="Efter klockan eller solen" />
      <div className="schemalista">
        {s.schedules.map((sc) => (
          <div key={sc.id} className={'schemakort' + (sc.on ? '' : ' av')}>
            <button className="schemakort-text" onClick={() => go(`/schema-ny?id=${sc.id}`)}>
              <span className="schemakort-namn">{sc.name}</span>
              <span className="schemakort-rad"><Icon name={sc.start.startsWith('sun') ? 'sun' : 'clock'} size={14} stroke={1.8} />{sc.fade ? `Tonar upp ${sc.fade} min, fullt ${whenLabel(sc.start).toLowerCase()}` : `Tänds ${whenLabel(sc.start)}`}</span>
              <span className="schemakort-rad"><Icon name={sc.stop.startsWith('sun') ? 'sun' : 'clock'} size={14} stroke={1.8} />Släcks {whenLabel(sc.stop).toLowerCase()}</span>
              <span className="schemakort-fot">{daysLabel(sc.days)} · {sc.targets.map((id) => P.find((p) => p.id === id)?.name).filter(Boolean).join(', ')}</span>
            </button>
            <Switch on={sc.on} label={`${sc.name} ${sc.on ? 'av' : 'på'}`} onToggle={() => toggleSchedule(sc.id)} />
          </div>
        ))}
        <button className="linje linje-lank" onClick={() => go('/schema-ny?id=ny')}>
          <span className="linje-namn plus-rad"><Icon name="plus" size={16} stroke={2} />Nytt schema</span>
        </button>
      </div>
    </div>
  );
}

function NarVal({ label, value, onChange, allowNever }: { label: string; value: string; onChange: (v: string) => void; allowNever?: boolean }) {
  const kind = !value ? 'aldrig' : value.startsWith('time:') ? 'tid' : value;
  const opts: [string, string][] = [['tid', 'Tid'], ['sunset', 'Solnedgång'], ['sunrise', 'Soluppgång'], ...(allowNever ? [['aldrig', 'Aldrig'] as [string, string]] : [])];
  return (
    <div className="narval">
      <span className="sektion-rubrik inline">{label}</span>
      <div className="hem4-scener" role="group" aria-label={label}>
        {opts.map(([k, l]) => (
          <button key={k} className={'scenknapp' + (kind === k ? ' is-on' : '')} aria-pressed={kind === k}
            onClick={() => onChange(k === 'tid' ? (value.startsWith('time:') ? value : 'time:07:00') : k === 'aldrig' ? '' : k)}>{l}</button>
        ))}
      </div>
      {kind === 'tid' && <input type="time" className="stor-input tid" aria-label={`${label}, klockslag`} value={value.slice(5)} onChange={(e) => onChange(`time:${e.target.value}`)} />}
      {(kind === 'sunset' || kind === 'sunrise') && <p className="fotnot">Idag {sunTime(kind)}. Följer solen hela året.</p>}
    </div>
  );
}

export function SchemaEditor() {
  const s = useApp((x) => x);
  const qid = query('id') ?? 'ny';
  const orig = s.schedules.find((x) => x.id === qid);
  const [sc, setSc] = useState<Schedule>(() => orig ?? { id: `sch${Date.now().toString(36)}`, name: '', on: true, targets: [], value: 70, start: 'sunset', stop: 'time:23:00', days: [0, 1, 2, 3, 4, 5, 6] });
  const up = (p: Partial<Schedule>) => setSc((x) => ({ ...x, ...p }));
  const lamps = allPlacements(s).filter((p) => isLightLike(p) || p.kind === 'relay' || (p.kind === 'plug'));
  const ok = sc.name.trim() && sc.targets.length && sc.days.length && sc.start;
  return (
    <div className="skarm lista-skarm hem4 editor">
      <Header title={orig ? 'Ändra schema' : 'Nytt schema'} backTo="/schema" backLabel="Schema" />
      <div className="falt">
        <input className="stor-input" value={sc.name} onChange={(e) => up({ name: e.target.value.slice(0, 28) })} placeholder="Namn, t.ex. Fasad" aria-label="Schemats namn" />
      </div>

      <NarVal label={sc.fade ? 'Fullt ljus' : 'Tänds'} value={sc.start} onChange={(v) => up({ start: v })} />
      <div className="linjer topp-luft">
        <div className="linje">
          <span className="linje-main statisk"><span className="linje-namn">Mjukt uppvaknande</span><span className="linje-status">{sc.fade ? `tonar upp ${sc.fade} min` : 'Av'}</span></span>
          <Switch on={!!sc.fade} label="Mjukt uppvaknande" onToggle={() => up({ fade: sc.fade ? undefined : 20 })} />
        </div>
      </div>
      {!!sc.fade && (
        <>
          <div className="hem4-scener" role="group" aria-label="Hur länge ljuset tonar upp">
            {[10, 20, 30, 45].map((m) => <button key={m} className={'scenknapp' + (sc.fade === m ? ' is-on' : '')} aria-pressed={sc.fade === m} onClick={() => up({ fade: m })}>{m} min</button>)}
          </div>
          <p className="fotnot">Ljuset börjar svagt och varmt {sc.fade} minuter före och är fullt och neutralt på tiden – som en soluppgång.</p>
        </>
      )}
      <NarVal label="Släcks" value={sc.stop} onChange={(v) => up({ stop: v })} allowNever />

      <span className="sektion-rubrik">Dagar</span>
      <div className="dagar" role="group" aria-label="Dagar">
        {DAYS.map(([n, l]) => {
          const on = sc.days.includes(n);
          return <button key={n} className={'dag' + (on ? ' is-on' : '')} aria-pressed={on} aria-label={['Söndag', 'Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag'][n]}
            onClick={() => up({ days: on ? sc.days.filter((x) => x !== n) : [...sc.days, n] })}>{l}</button>;
        })}
      </div>

      <span className="sektion-rubrik">Ljusnivå när det tänds · {sc.value} %</span>
      <div className="falt"><Dimmer value={sc.value} on label="Ljusnivå" onChange={(v) => up({ value: v })} /></div>

      <span className="sektion-rubrik">Enheter · {sc.targets.length}</span>
      <div className="linjer">
        {lamps.map((p) => {
          const on = sc.targets.includes(p.id);
          return (
            <button key={p.id} className="linje val-linje" role="checkbox" aria-checked={on}
              onClick={() => up({ targets: on ? sc.targets.filter((x) => x !== p.id) : [...sc.targets, p.id] })}>
              <span className="bock">{on && <Icon name="check" size={14} stroke={2.6} />}</span>
              <span className="linje-namn">{p.name}</span>
              <span className="linje-status">{roomById(p.room)?.name}</span>
            </button>
          );
        })}
      </div>

      <div className="knapprad">
        {orig && <button className="knapp-linje" onClick={() => { deleteSchedule(orig.id); back('/schema'); }}>Ta bort</button>}
        <button className="knapp-fylld" disabled={!ok} onClick={() => { upsertSchedule({ ...sc, name: sc.name.trim() }); toast(`${sc.name.trim()} är sparat.`); back('/schema'); }}>
          {ok ? 'Spara' : 'Namn, dag och minst en enhet'}
        </button>
      </div>
    </div>
  );
}

/* ================= Knappar ================= */

const PRESSES: [keyof ButtonBinding, string][] = [['single', 'Ett tryck'], ['double', 'Dubbelklick'], ['long', 'Långt tryck']];

export function Knappar() {
  const s = useApp((x) => x);
  const buttons = allPlacements(s).filter((p) => p.kind === 'button');
  const [open, setOpen] = useState<string | null>(null);
  const options = ['toggle', 'allt-av', ...homeScenes(s).map((x) => `scene:${x.id}`), ''];
  return (
    <div className="skarm lista-skarm hem4">
      <Header title="Knappar" backTo="/automation" backLabel="Automation" status="Koppla scener till knapparna på väggen" />
      {buttons.length === 0 && <p className="fotnot">Inga trådlösa knappar än. Lägg till en under Mer → Lägg till enhet.</p>}
      {buttons.map((b) => {
        const bind = buttonBinding(b.id);
        return (
          <section key={b.id} className="knappsektion">
            <span className="sektion-rubrik">{b.name} · {roomById(b.room)?.name}</span>
            <div className="linjer">
              {PRESSES.map(([k, l]) => {
                const key = `${b.id}:${k}`;
                return (
                  <div key={k}>
                    <div className="linje">
                      <button className="linje-main" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key}>
                        <span className="linje-namn">{l}</span>
                        <span className="linje-status">{actionLabel(bind[k])}</span>
                      </button>
                      <button className="textknapp" onClick={() => pressButtonAs(b.id, k)} aria-label={`Testa ${l.toLowerCase()}`}>Testa</button>
                    </div>
                    {open === key && (
                      <div className="radioval" role="radiogroup" aria-label={l}>
                        {options.map((o) => (
                          <button key={o || 'inget'} role="radio" aria-checked={bind[k] === o} className={'radio-rad' + (bind[k] === o ? ' is-on' : '')}
                            onClick={() => { bindButton(b.id, k, o); setOpen(null); }}>
                            <span>{actionLabel(o)}</span><span className="radio-ring" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
