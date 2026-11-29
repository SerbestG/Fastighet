import { useState } from 'react';
import { insightFor } from '../agir/insights';
import { Icon } from '../components/Icon';
import { Pills } from '../components/ui';
import { RoomModal } from '../components/RoomModal';
import { FLOORS, isLightLike, ROOMS, type Room } from '../home/model';
import { HOME_SCENES } from '../home/scenes';
import { toneOf } from '../home/tones';
import { go, query } from '../router';
import { allPlacements, applyScene, placement, sceneById, setDevice, snooze, useApp, type AppState } from '../state/store';
import { deviceStatus, fmtTemp, indoorTemp } from '../state/derived';

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? 'God natt' : h < 10 ? 'God morgon' : h < 17 ? 'God dag' : 'God kväll';
};

/** Det rummet säger om sig självt: temperatur, ljus och sådant som behöver åtgärdas. */
function roomSummary(s: AppState, r: Room) {
  const dv = allPlacements(s).filter((p) => p.room === r.id);
  const lamps = dv.filter((p) => isLightLike(p));
  const lit = lamps.filter((p) => s.devices[p.id]?.on);
  const heat = dv.find((p) => p.kind === 'heat');
  const temp = heat && s.devices[heat.id] ? fmtTemp(s.devices[heat.id].reading ?? s.devices[heat.id].value) : null;
  const warn = dv.find((p) => {
    const d = s.devices[p.id];
    return d && ((p.kind === 'window' && !d.on) || (p.kind === 'lock' && !d.on) || (p.kind === 'leak' && d.alert));
  });
  const warnText = warn ? (warn.kind === 'window' ? 'Fönster öppet' : warn.kind === 'lock' ? 'Olåst' : 'Läcka!') : null;
  const level = lit.length ? lit.reduce((a, p) => a + s.devices[p.id].value, 0) / lit.length / 100 : 0;
  const tone = lit.length ? toneOf(s.devices[lit[0].id].tone) : null;
  // Rum utan lampor och värme: visa det viktigaste de har – låset, läckagevakten, fläkten.
  const key = !lamps.length && !temp ? dv.find((p) => ['lock', 'leak', 'relay', 'charger', 'media', 'plug'].includes(p.kind)) : undefined;
  const keyText = key ? `${key.kind === 'relay' || key.kind === 'plug' ? key.name + ' ' : ''}${deviceStatus(key, s).toLowerCase()}`.replace(/^./, (c) => c.toUpperCase()) : null;
  return { dv, lamps, lit, temp, warnText, level, tone, keyText };
}

/** Hem: hälsning, en rad från Agir, scener och rummen. 3D-huset är en knapp bort. */
export function Hem() {
  const s = useApp((x) => x);
  const ins = insightFor(s, 'hem');
  const fromList = query('enhet');
  const [open, setOpen] = useState<{ room: string; sel: string | null } | null>(() => {
    const p = fromList ? placement(fromList) : undefined;
    return p ? { room: p.room, sel: p.id } : null;
  });

  return (
    <div className="skarm lista-skarm hem">
      <header className="head">
        <div className="head-text">
          <span className="status">{greeting()} · {fmtTemp(indoorTemp(s))} inne · {fmtTemp(s.outdoor)} ute</span>
          <h1>Villa Agir</h1>
        </div>
      </header>

      <div className={'agir-rad-hem' + (ins.urgent ? ' viktig' : '')}>
        <button className="agir-rad-hem-text" onClick={() => go('/agir', { replace: true })}>
          <Icon name="spark" size={15} stroke={1.8} />
          <span>{ins.text}</span>
        </button>
        {ins.action && (
          <div className="agir-rad-hem-knappar">
            <button className="knapp-acc liten tryck" onClick={ins.action.run}>{ins.action.label}</button>
            {!ins.urgent && <button className="knapp-ghost liten tryck" onClick={() => snooze(ins.id)}>Inte nu</button>}
          </div>
        )}
      </div>

      <div className="hem-scener">
        <Pills label="Scener" options={[...HOME_SCENES, ...s.customScenes]} value={s.scene} onPick={(id) => applyScene(sceneById(id)!)} />
      </div>

      {FLOORS.map((f) => (
        <section key={f.id} aria-label={f.label}>
          <span className="sektion">{f.label}</span>
          <div className="rumskort">
            {ROOMS.filter((r) => r.floor === f.id).map((r) => {
              const m = roomSummary(s, r);
              if (!m.dv.length) return null;
              const on = m.lit.length > 0;
              const glow = m.tone ? { background: `radial-gradient(120% 110% at 0% 0%, rgba(${m.tone.rgb},${(0.1 + m.level * 0.28).toFixed(2)}), rgba(${m.tone.rgb},0) 70%), var(--kort)` } : undefined;
              const sub = [m.temp, m.lamps.length ? (on ? `${m.lit.length} ${m.lit.length === 1 ? 'tänd' : 'tända'}` : 'Släckt') : null, m.keyText].filter(Boolean).join(' · ');
              return (
                <div key={r.id} className={'rumkort' + (on ? ' pa' : '')} style={glow}>
                  <button className="rumkort-main tryck" onClick={() => setOpen({ room: r.id, sel: null })} aria-label={`${r.name}, ${sub}${m.warnText ? ', ' + m.warnText : ''}`}>
                    <span className="rumkort-namn">{r.name}</span>
                    <span className="rumkort-sub">{sub || `${m.dv.length} ${m.dv.length === 1 ? 'enhet' : 'enheter'}`}</span>
                    {m.warnText && <span className="rumkort-varn">{m.warnText}</span>}
                  </button>
                  {m.lamps.length > 0 && (
                    <button className={'rumkort-kraft tryck' + (on ? ' pa' : '')} aria-pressed={on} aria-label={on ? `Släck ${r.def}` : `Tänd ${r.def}`}
                      style={on && m.tone ? { background: m.tone.hex, boxShadow: `0 0 18px rgba(${m.tone.rgb},0.5)` } : undefined}
                      onClick={() => m.lamps.forEach((l) => setDevice(l.id, { on: !on, value: s.devices[l.id]?.value || 70 }))}>
                      <Icon name="power" size={17} stroke={2.2} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <button className="visa-huset tryck" onClick={() => go('/huset')}>
        <Icon name="grid" size={18} stroke={1.7} />Visa huset i 3D
      </button>

      {open && <RoomModal room={open.room} sel={open.sel} onClose={() => setOpen(null)} />}
    </div>
  );
}
