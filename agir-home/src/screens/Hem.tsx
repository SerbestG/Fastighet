import { useRef, useState } from 'react';
import { insightFor } from '../agir/insights';
import { Icon, type IconName } from '../components/Icon';
import { Logo } from '../components/Logo';
import { roomLamps, roomLevel, toggleRoom } from '../components/Ljus';
import { LjusBild, rumsLjus } from '../components/LjusBild';
import { useCloud } from '../cloud';
import { RoomModal } from '../components/RoomModal';
import { isLightLike, ROOMS, type Room } from '../home/model';
import { go, query } from '../router';
import { allPlacements, applyScene, homeScenes, lasVisning, placement, sceneById, setAlarm, setMany, snooze, tryckLas, useApp, type AppState } from '../state/store';
import { fmtTemp, indoorTemp } from '../state/derived';

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? 'God natt' : h < 10 ? 'God morgon' : h < 17 ? 'God dag' : 'God kväll';
};

/** Rummet som en fotoruta (som i Apples Hem): ett tryck tänder eller släcker, pilen eller ett långt tryck öppnar rummet. */
export function RumsRuta({ s, r }: { s: AppState; r: Room }) {
  const lamps = roomLamps(s, r.id);
  const lv = roomLevel(s, lamps);
  const dv = allPlacements(s).filter((p) => p.room === r.id);
  const heat = dv.find((p) => p.kind === 'heat');
  const temp = heat && s.devices[heat.id] ? fmtTemp(s.devices[heat.id].reading ?? s.devices[heat.id].value) : null;
  const warn = dv.find((p) => { const d = s.devices[p.id]; return d && ((p.kind === 'window' && !d.on) || (p.kind === 'leak' && d.alert)); });
  const { puls } = rumsLjus(s, r.id);
  const status = warn ? (warn.kind === 'window' ? 'Fönster öppet' : 'Läcka!') : lamps.length ? (lv.on ? `Tänt ${lv.value} %` : 'Släckt') : temp ?? '';
  const timer = useRef<number>();
  const lang = useRef(false);
  const tryck = () => {
    if (lang.current) { lang.current = false; return; }
    if (lamps.length) toggleRoom(s, lamps); else go(`/rum?id=${r.id}`);
  };
  return (
    <div className={'rumsruta' + (lv.on ? ' is-on' : '') + (puls ? ' andrad' : '') + (warn ? ' varn' : '')}>
      <button className="rumsruta-knapp" onClick={tryck}
        onPointerDown={() => { lang.current = false; timer.current = window.setTimeout(() => { lang.current = true; navigator.vibrate?.(8); go(`/rum?id=${r.id}`); }, 550); }}
        onPointerUp={() => window.clearTimeout(timer.current)} onPointerLeave={() => window.clearTimeout(timer.current)} onContextMenu={(e) => e.preventDefault()}
        aria-label={lamps.length ? `${r.name}: ${lv.on ? `tänt ${lv.value} procent. Tryck för att släcka` : 'släckt. Tryck för att tända'}` : `Öppna ${r.name}`}>
        <LjusBild s={s} room={r.id} />
        <span className="rumsruta-text">
          <span className="rumsruta-namn">{r.name}</span>
          <span className="rumsruta-status">{status}{temp && status !== temp ? ` · ${temp}` : ''}</span>
        </span>
      </button>
      <button className="rumsruta-oppna" onClick={() => go(`/rum?id=${r.id}`)} aria-label={`Öppna ${r.name}`}>
        <Icon name="chevron" size={16} stroke={2} />
      </button>
    </div>
  );
}

/** En av de tre stora rutorna överst: ett tryck gör det vanligaste. */
export function SnabbRuta({ ikon, namn, status, pa, varn, onClick, label }: { ikon: IconName; namn: string; status: string; pa: boolean; varn?: boolean; onClick: () => void; label: string }) {
  return (
    <button className={'snabbruta' + (pa ? ' is-on' : '') + (varn ? ' varn' : '')} onClick={onClick} aria-label={label}>
      <span className="snabbruta-ikon" aria-hidden="true"><Icon name={ikon} size={20} stroke={1.9} /></span>
      <span className="snabbruta-namn">{namn}</span>
      <span className="snabbruta-status">{status}</span>
    </button>
  );
}

/** Hem: läget på en rad, tre snabbrutor, scener och rummen. Inget mer. */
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
  // Dörrens läge kommer från låset självt (aldrig gissat); ett tryck låser upp bara när den bevisligen är låst.
  const dorr = lock ? lasVisning(lock.id, s) : null;
  const tanda = P.filter((p) => isLightLike(p) && s.devices[p.id]?.on);
  const cloud = useCloud();
  const live = !!cloud.household && cloud.synced !== null;
  const larmat = s.alarm !== 'off';
  const lageText = [fmtTemp(indoorTemp(s)) + ' inne', s.outdoor !== null ? `${fmtTemp(s.outdoor)} ute` : null].filter(Boolean).join(' · ');

  return (
    <div className="skarm lista-skarm hem5">
      <header className="hem5-topp">
        <div className="hem5-rad">
          <Logo width={64} className="hem-logo" />
          <button className="hem5-mic tryck" aria-label="Fråga Agir" onClick={() => { try { sessionStorage.setItem('agir.lyssna', '1'); } catch { /* ok */ } go('/agir'); }}>
            <Icon name="mic" size={20} stroke={1.8} />
          </button>
        </div>
        <h1>{greeting()}{s.ownerName ? `, ${s.ownerName}` : ''}</h1>
        <span className="hem5-lage">
          <span className={'live-prick' + (live && s.online ? '' : ' av')} aria-hidden="true" />{lageText}
        </span>
      </header>

      {/* Agir säger bara något när det finns något att göra. */}
      {(ins.urgent || ins.action) && (
        <div className={'hem5-agir' + (ins.urgent ? ' varn' : '')}>
          <p>{ins.text}</p>
          {ins.action && (
            <div className="hem4-agir-knappar">
              <button className="textknapp stark" onClick={ins.action.run}>{ins.action.label}</button>
              {!ins.urgent && <button className="textknapp" onClick={() => snooze(ins.id)}>Inte nu</button>}
            </div>
          )}
        </div>
      )}

      <div className="snabbrutor">
        {lock && dorr && <SnabbRuta ikon={dorr.last ? 'lock' : 'unlock'} namn="Ytterdörr" status={dorr.status} pa={dorr.last} varn={dorr.varn}
          label={dorr.etikett} onClick={() => tryckLas(lock.id)} />}
        <SnabbRuta ikon="shield" namn="Larm" status={s.alarm === 'off' ? 'Av' : s.alarm === 'perimeter' ? 'Skalskydd' : 'På'} pa={larmat}
          label={larmat ? 'Larmet är på. Tryck för att stänga av' : 'Larmet är av. Tryck för att larma'} onClick={() => setAlarm(larmat ? 'off' : 'full')} />
        <SnabbRuta ikon="light" namn="Ljus" status={tanda.length ? `${tanda.length} tända` : 'Allt släckt'} pa={tanda.length > 0}
          label={tanda.length ? `${tanda.length} lampor tända. Tryck för att släcka allt` : 'Allt är släckt'}
          onClick={() => { if (tanda.length) setMany(Object.fromEntries(tanda.map((p) => [p.id, { on: false }]))); }} />
      </div>

      <div className="hem5-scener" role="group" aria-label="Scener">
        {homeScenes(s).map((sc) => (
          <button key={sc.id} className={'scenchip' + (s.scene === sc.id ? ' is-on' : '')} aria-pressed={s.scene === sc.id} onClick={() => applyScene(sceneById(sc.id)!)}>
            <span className="scenchip-prick" style={{ background: sc.dot }} aria-hidden="true" />{sc.label}
          </button>
        ))}
      </div>

      <div className="rumsrutor">
        {ROOMS.map((r) => <RumsRuta key={r.id} s={s} r={r} />)}
      </div>

      {open && <RoomModal room={open.room} sel={open.sel} onClose={() => setOpen(null)} />}
    </div>
  );
}
