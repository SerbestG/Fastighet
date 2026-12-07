import { oppnaAgir } from '../agir/narvaro';
import { delat, useHall } from '../components/atmos/useHall';
import { Tal } from '../components/atmos/Tal';
import { useRef, useState } from 'react';
import { insightFor } from '../agir/insights';
import { Icon, type IconName } from '../components/Icon';
import { Switch } from '../components/ui';
import { roomLamps, roomLevel, toggleRoom } from '../components/Ljus';
import { LjusBild, rumsLjus } from '../components/LjusBild';
import { useCloud } from '../cloud';
import { RoomModal } from '../components/RoomModal';
import { HOME, isLightLike, ROOMS, type Room } from '../home/model';
import { go, query } from '../router';
import { allPlacements, applyScene, homeScenes, lasVisning, placement, sceneById, setAlarm, setMany, snooze, tryckLas, useApp, type AppState } from '../state/store';
import { fmtTemp, indoorTemp } from '../state/derived';
import { vantarPaNagon } from '../state/visning';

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

/** En snabbruta: ett tryck gör det vanligaste. Vippan visar läget, men hela rutan är knappen. */
export function SnabbRuta({ ikon, namn, status, pa, varn, onClick, onHall, label }: { ikon: IconName; namn: string; status: string; pa: boolean; varn?: boolean; onClick: () => void; onHall?: () => void; label: string }) {
  const g = useHall(onClick, onHall);
  return (
    <button className={'snabbruta' + (pa ? ' is-on' : '') + (varn ? ' varn' : '')} {...g} aria-label={label}>
      <span className="snabbruta-huvud" aria-hidden="true">
        <span className="snabbruta-ikon"><Icon name={ikon} size={20} stroke={1.9} /></span>
        <span className="snabbruta-vippa"><span /></span>
      </span>
      <span className="snabbruta-namn">{namn}</span>
      <span className="snabbruta-status">{status}</span>
    </button>
  );
}

/** Rummet som syns stort på Hem: det som lyser mest just nu, annars köket. */
function standardRum(s: AppState) {
  let bast = ROOMS.find((r) => r.id === 'kok') ?? ROOMS[0], max = -1;
  for (const r of ROOMS) {
    const lv = roomLevel(s, roomLamps(s, r.id));
    if (lv.on && lv.value > max) { max = lv.value; bast = r; }
  }
  return bast.id;
}

/** Ett rum i stort format: fotot följer ljuset, glaspanelen tänder och släcker, pilen öppnar rummet. */
/** Stämningar i hero-kapseln: riktiga scener, samma som i scenraden. */
const HERO_SCENER = ['morgon', 'natt', 'avkoppling'];

function RumsHero({ s, r }: { s: AppState; r: Room }) {
  const lamps = roomLamps(s, r.id);
  const lv = roomLevel(s, lamps);
  const dv = allPlacements(s).filter((p) => p.room === r.id);
  const heat = dv.find((p) => p.kind === 'heat');
  const temp = heat && s.devices[heat.id] ? fmtTemp(s.devices[heat.id].reading ?? s.devices[heat.id].value) : null;
  const vantar = vantarPaNagon(lamps.map((l) => l.id), s);
  return (
    <div className={'hero' + (lv.on ? ' is-on' : '')}>
      <button className="hero-foto" style={delat(`rum-${r.id}`)} onClick={() => go(`/rum?id=${r.id}`)} aria-label={`Öppna ${r.name}`}>
        <LjusBild s={s} room={r.id} />
      </button>
      {lamps.length > 0 && (
        <span className="hero-vippa glasyta"><Switch on={lv.on} label={lv.on ? `Släck allt ${r.def}` : `Tänd allt ${r.def}`} onToggle={() => toggleRoom(s, lamps)} /></span>
      )}
      <div className="hero-lagen glasyta" role="group" aria-label="Stämning">
        {HERO_SCENER.map((id) => {
          const sc = sceneById(id);
          if (!sc) return null;
          return (
            <button key={id} className={'hero-lage' + (s.scene === id ? ' is-on' : '')} aria-pressed={s.scene === id} onClick={() => applyScene(sc)}>
              <span className="hero-lage-ikon"><Icon name={id === 'natt' ? 'moon' : id === 'morgon' ? 'sun' : 'spark'} size={16} stroke={1.9} /></span>
              <span className="hero-lage-namn">{id === 'avkoppling' ? 'Lugn' : sc.label}</span>
            </button>
          );
        })}
      </div>
      <span className="hero-text hero-text7" aria-hidden="true">
        <span className="hero-namn">{r.name}</span>
        <span className="hero-sub"><span className={'hero-prick' + (vantar ? ' vantar' : lv.on ? ' pa' : '')} />{vantar ? 'Väntar på bekräftelse' : [lamps.length ? (lv.on ? `Tänt ${lv.value} %` : 'Släckt') : null, `${dv.length} enheter`, temp].filter(Boolean).join(' · ')}</span>
      </span>
    </div>
  );
}

const rubrik = (s: AppState, tanda: number, bradskande: boolean) =>
  bradskande ? 'Något behöver dig.' : s.alarm !== 'off' ? 'Huset är larmat.' : tanda ? `${tanda} ${tanda === 1 ? 'lampa lyser' : 'lampor lyser'}.` : 'Allt är lugnt hemma.';

/** Hem: hälsning, läget i en mening, ett rum i stort, tre snabbrutor, scener och hushållet. */
export function Hem() {
  const s = useApp((x) => x);
  const ins = insightFor(s, 'hem');
  const fromList = query('enhet');
  const [open, setOpen] = useState<{ room: string; sel: string | null } | null>(() => {
    const p = fromList ? placement(fromList) : undefined;
    return p ? { room: p.room, sel: p.id } : null;
  });
  const [valt, setValt] = useState<string | null>(null);
  const P = allPlacements(s);
  const lock = P.find((p) => p.kind === 'lock');
  // Dörrens läge kommer från låset självt (aldrig gissat); ett tryck låser upp bara när den bevisligen är låst.
  const dorr = lock ? lasVisning(lock.id, s) : null;
  const tanda = P.filter((p) => isLightLike(p) && s.devices[p.id]?.on);
  const cloud = useCloud();
  const live = !!cloud.household && cloud.synced !== null;
  const larmat = s.alarm !== 'off';
  const lageText = [fmtTemp(indoorTemp(s)) + ' inne', s.outdoor !== null ? `${fmtTemp(s.outdoor)} ute` : null].filter(Boolean).join(' · ');
  const heroId = valt && ROOMS.some((r) => r.id === valt) ? valt : standardRum(s);
  const hero = ROOMS.find((r) => r.id === heroId) ?? ROOMS[0];
  const namn = s.ownerName || '';
  const antal = cloud.household ? cloud.members.length : s.members.length;

  return (
    <div className="skarm lista-skarm hem6">
      <header className="hem6-topp">
        <button className="hem6-ava tryck" onClick={() => go('/konto')} aria-label="Konto och hushåll">{(namn || HOME.short).slice(0, 1).toUpperCase()}</button>
        <span className="hem6-hej">
          <span className="hem6-halsning">{greeting()}</span>
          <span className="hem6-namn">{namn || HOME.name}</span>
        </span>
        <button className="hem6-rund tryck" aria-label="Fråga Agir" onClick={() => oppnaAgir({ lyssna: true })}>
          <Icon name="mic" size={19} stroke={1.8} />
        </button>
        <button className="hem6-rund tryck" aria-label="Händelser" onClick={() => go('/handelser')}>
          <Icon name="bell" size={19} stroke={1.8} />{ins.urgent && <span className="hem6-prick" aria-hidden="true" />}
        </button>
      </header>

      <div className="hem6-rubrik">
        <h1>{rubrik(s, tanda.length, !!ins.urgent)}</h1>
        <span className="hem6-lage"><span className={'live-prick' + (live && s.online ? '' : ' av')} aria-hidden="true" /><Tal text={lageText} /></span>
      </div>

      {/* Agir säger bara något när det finns något att göra. */}
      {(ins.urgent || ins.action) && (
        <div className={'hem6-agir glasyta' + (ins.urgent ? ' varn' : '')}>
          <span className="hem6-agir-ikon" aria-hidden="true"><Icon name="spark" size={16} stroke={1.9} /></span>
          <div className="hem6-agir-text">
            <p>{ins.text}</p>
            {ins.action && (
              <div className="hem4-agir-knappar">
                <button className="textknapp stark" onClick={ins.action.run}>{ins.action.label}</button>
                {!ins.urgent && <button className="textknapp" onClick={() => snooze(ins.id)}>Inte nu</button>}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="rumsflikar" role="tablist" aria-label="Rum">
        {ROOMS.map((r) => (
          <button key={r.id} role="tab" aria-selected={r.id === hero.id} className={'rumsflik' + (r.id === hero.id ? ' is-on' : '')} onClick={() => setValt(r.id)}>{r.name}</button>
        ))}
      </div>
      <RumsHero s={s} r={hero} />

      <div className="snabbrutor">
        {lock && dorr && <SnabbRuta ikon={dorr.last ? 'lock' : 'unlock'} namn="Ytterdörr" status={dorr.status} pa={dorr.last} varn={dorr.varn}
          label={dorr.etikett} onClick={() => tryckLas(lock.id)} onHall={() => go('/sakerhet')} />}
        <SnabbRuta ikon="shield" namn="Larm" status={s.alarm === 'off' ? 'Av' : s.alarm === 'perimeter' ? 'Skalskydd' : 'På'} pa={larmat}
          label={larmat ? 'Larmet är på. Tryck för att stänga av' : 'Larmet är av. Tryck för att larma'} onClick={() => setAlarm(larmat ? 'off' : 'full')} onHall={() => go('/sakerhet')} />
        <SnabbRuta ikon="light" namn="Ljus" status={vantarPaNagon(P.filter(isLightLike).map((p) => p.id), s) ? 'Väntar…' : tanda.length ? `${tanda.length} tända` : 'Allt släckt'} pa={tanda.length > 0}
          label={tanda.length ? `${tanda.length} lampor tända. Tryck för att släcka allt` : 'Allt är släckt'}
          onClick={() => { if (tanda.length) setMany(Object.fromEntries(tanda.map((p) => [p.id, { on: false }]))); }} onHall={() => go('/rummen')} />
      </div>

      <div className="sektion-rubrik"><span>Scener</span><button className="textknapp" onClick={() => go('/scener')}>Ändra</button></div>
      <div className="hem5-scener" role="group" aria-label="Scener">
        {homeScenes(s).map((sc) => (
          <button key={sc.id} className={'scenchip' + (s.scene === sc.id ? ' is-on' : '')} aria-pressed={s.scene === sc.id} onClick={() => applyScene(sceneById(sc.id)!)}>
            <span className="scenchip-prick" style={{ background: sc.dot }} aria-hidden="true" />{sc.label}
          </button>
        ))}
      </div>

      <button className="hushall6 glasyta tryck" onClick={() => go('/konto')}>
        <span className="hushall6-text">
          <span className="hushall6-titel">Hushållet</span>
          <span className="hushall6-sub">{cloud.household ? `${antal} ${antal === 1 ? 'person har' : 'personer har'} tillgång` : 'Bjud in de du bor med'}</span>
        </span>
        <span className="avatarer6" aria-hidden="true">
          {cloud.household && cloud.members.slice(0, 4).map((m) => <span key={m.user_id}>{(m.display_name || '?').slice(0, 1).toUpperCase()}</span>)}
          <span className="avatar6-plus"><Icon name="plus" size={14} stroke={2.2} /></span>
        </span>
      </button>

      {open && <RoomModal room={open.room} sel={open.sel} onClose={() => setOpen(null)} />}
    </div>
  );
}
