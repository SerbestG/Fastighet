import { useState } from 'react';
import { insightFor } from '../agir/insights';
import { Icon } from '../components/Icon';
import { Switch } from '../components/ui';
import { Logo } from '../components/Logo';
import { Dimmer, Kraft, roomLamps, roomLevel, setRoomLevel, toggleRoom } from '../components/Ljus';
import { LjusBild, rumsLjus } from '../components/LjusBild';
import { useCloud } from '../cloud';
import { RoomModal } from '../components/RoomModal';
import { HOME, isLightLike, ROOMS, type Room } from '../home/model';
import { go, query } from '../router';
import { allPlacements, applyScene, homeScenes, placement, sceneById, setAlarm, setDevice, snooze, useApp, type AppState } from '../state/store';
import { deviceStatus, fmtNum, fmtTemp, indoorTemp, cheapestWindow } from '../state/derived';

const cheap = () => cheapestWindow().label;

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? 'God natt' : h < 10 ? 'God morgon' : h < 17 ? 'God dag' : 'God kväll';
};

/** Rummet som kort: foto, status, strömknapp och dimmer direkt i kortet. Tryck på fotot eller namnet för hela rummet. */
function RumsKort({ s, r }: { s: AppState; r: Room }) {
  const lamps = roomLamps(s, r.id);
  const lv = roomLevel(s, lamps);
  const dv = allPlacements(s).filter((p) => p.room === r.id);
  const heat = dv.find((p) => p.kind === 'heat');
  const temp = heat && s.devices[heat.id] ? fmtTemp(s.devices[heat.id].reading ?? s.devices[heat.id].value) : null;
  const warn = dv.find((p) => { const d = s.devices[p.id]; return d && ((p.kind === 'window' && !d.on) || (p.kind === 'leak' && d.alert)); });
  // Rörelse den senaste minuten: någon är i rummet just nu.
  const rorelse = dv.some((p) => p.kind === 'motion' && Date.now() - (s.devices[p.id]?.lastMotion ?? 0) < 60000);
  const sub = warn ? (warn.kind === 'window' ? 'Fönster öppet' : 'Läcka!') : [lv.on ? `${lv.value} %` : 'Släckt', temp, rorelse ? 'rörelse nyss' : null].filter(Boolean).join(' · ');
  const { puls } = rumsLjus(s, r.id);
  const dimmable = lamps.some(isLightLike);
  const tone = lamps.map((l) => s.devices[l.id]?.tone).find(Boolean);
  return (
    <article className={'rumskort' + (lv.on ? ' is-on' : '') + (puls ? ' andrad' : '')}>
      <button className="rumskort-foto" onClick={() => go(`/rum?id=${r.id}`)} aria-label={`Öppna ${r.name}, ${lv.on ? `tänt ${lv.value} procent` : 'släckt'}`}>
        <LjusBild s={s} room={r.id} />
      </button>
      <div className="rumskort-text">
        <button className="rumskort-huvud" onClick={() => go(`/rum?id=${r.id}`)}>
          <span className="rumskort-namn">{r.name}</span>
          <Icon name="chevron" size={16} stroke={1.6} className="linje-pil" />
        </button>
        <span className={'rumskort-sub' + (warn ? ' varn' : '')}>{sub}</span>
        {lamps.length > 0 && (
          <div className="rumskort-reglage">
            <Kraft on={lv.on} label={lv.on ? `Släck ${r.def}` : `Tänd ${r.def}`} onClick={() => toggleRoom(s, lamps)} />
            {dimmable && <Dimmer value={lv.value || 70} on={lv.on} tone={tone} label={`Ljus ${r.def}`} min={0} onChange={(v) => setRoomLevel(lamps, v)} />}
          </div>
        )}
      </div>
    </article>
  );
}

/** Hem i stil 4: svart, rent, en siffra och vanliga strömbrytare. Agir talar i en mening. */
export function Hem() {
  const s = useApp((x) => x);
  const ins = insightFor(s, 'hem');
  const fromList = query('enhet');
  const [open, setOpen] = useState<{ room: string; sel: string | null } | null>(() => {
    const p = fromList ? placement(fromList) : undefined;
    return p ? { room: p.room, sel: p.id } : null;
  });
  const P = allPlacements(s);
  const lock = P.find((p) => p.kind === 'lock');
  const charger = P.find((p) => p.kind === 'charger');
  const locked = lock ? !!s.devices[lock.id]?.on : true;
  const cloud = useCloud();
  const live = !!cloud.household && cloud.synced !== null;
  const [whole, dec] = fmtNum(Math.round(indoorTemp(s) * 10) / 10, 1).split(',');

  return (
    <div className="skarm lista-skarm hem4">
      <header className="hem4-topp">
        <Logo width={78} className="hem-logo" />
        <span className={'hem4-rad' + (ins.urgent ? ' varn' : '')}>
          <span className={'live-prick' + (live && s.online ? '' : ' av')} aria-hidden="true" />
          {HOME.name} · {ins.urgent ? 'Behöver åtgärdas' : 'Allt är lugnt'}{live ? ' · live' : ''}
        </span>
        <h1>{greeting()}{s.ownerName ? `, ${s.ownerName}` : ''}</h1>
      </header>

      <div className="hem4-siffra" aria-label={`${fmtTemp(indoorTemp(s))} inne`}>
        <span>{whole}<small>,{dec ?? '0'}</small></span><sup>°</sup>
        <span className="hem4-ute">inne{s.outdoor !== null && <><br />{fmtTemp(s.outdoor)} ute</>}</span>
      </div>

      <div className="hem4-agir">
        <p><span className="hem4-prick" aria-hidden="true" />{ins.text}</p>
        {ins.action && (
          <div className="hem4-agir-knappar">
            <button className="textknapp stark" onClick={ins.action.run}>{ins.action.label}</button>
            {!ins.urgent && <button className="textknapp" onClick={() => snooze(ins.id)}>Inte nu</button>}
          </div>
        )}
      </div>

      <div className="hem4-scener" role="group" aria-label="Scener">
        {homeScenes(s).map((sc) => (
          <button key={sc.id} className={'scenknapp' + (s.scene === sc.id ? ' is-on' : '')} aria-pressed={s.scene === sc.id} onClick={() => applyScene(sceneById(sc.id)!)}>{sc.label}</button>
        ))}
      </div>

      <div className="rumskort-lista">
        {ROOMS.map((r) => <RumsKort key={r.id} s={s} r={r} />)}
      </div>

      <div className="sektion-rubrik">I huset</div>
      <div className="linjer">
        {lock && (
          <div className="linje">
            <button className="linje-main" onClick={() => setOpen({ room: lock.room, sel: lock.id })}>
              <span className="linje-namn">{lock.name}</span>
              <span className={'linje-status' + (locked ? '' : ' varn')}>{deviceStatus(lock, s)}</span>
            </button>
            <Switch on={locked} label={locked ? 'Lås upp ytterdörren' : 'Lås ytterdörren'} onToggle={() => setDevice(lock.id, { on: !locked })} />
          </div>
        )}
        {charger && s.devices[charger.id] && (() => {
          const d = s.devices[charger.id];
          const charging = d.mode !== 'pause';
          return (
            <div className="linje">
              <button className="linje-main" onClick={() => setOpen({ room: charger.room, sel: charger.id })}>
                <span className="linje-namn">Laddbox</span>
                <span className="linje-status">{!d.on ? 'Ingen bil' : d.mode === 'now' ? `Laddar nu · ${d.value} %` : d.mode === 'pause' ? 'Pausad' : `Smart · ${cheap()} · ${d.value} %`}</span>
              </button>
              <Switch on={charging} label={charging ? 'Pausa laddningen' : 'Starta smart laddning'} onToggle={() => setDevice(charger.id, { mode: charging ? 'pause' : 'smart' })} />
            </div>
          );
        })()}
        <div className="linje">
          <button className="linje-main" onClick={() => go('/sakerhet')}>
            <span className="linje-namn">Larm</span>
            <span className="linje-status">{s.alarm === 'off' ? 'Av' : s.alarm === 'perimeter' ? 'Skalskydd' : 'Fullt larm'}</span>
          </button>
          <Switch on={s.alarm !== 'off'} label={s.alarm === 'off' ? 'Slå på larmet' : 'Stäng av larmet'} onToggle={() => setAlarm(s.alarm === 'off' ? 'full' : 'off')} />
        </div>
        <button className="linje linje-lank" onClick={() => go('/huset')}>
          <span className="linje-namn">Visa huset i 3D</span>
          <Icon name="chevron" size={16} stroke={1.6} className="linje-pil" />
        </button>
      </div>

      {open && <RoomModal room={open.room} sel={open.sel} onClose={() => setOpen(null)} />}
    </div>
  );
}
