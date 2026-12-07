import { useState } from 'react';
import { RoomModal } from '../components/RoomModal';
import { Icon } from '../components/Icon';
import { Header, Switch } from '../components/ui';
import { GlowSlider } from '../components/GlowSlider';
import { Dimmer, Kraft, roomLamps, roomLevel, setRoomLevel, toggleRoom, TonKnapp } from '../components/Ljus';
import { HOME, isLightLike, roomById, ROOMS, type Placement } from '../home/model';
import { ROOM_PHOTO, shrinkPhoto } from '../home/photos';
import { LjusBild } from '../components/LjusBild';
import { toast } from '../components/toast';
import { back, go, query } from '../router';
import { allPlacements, setDevice, setRoomPhoto, useApp, type AppState } from '../state/store';
import { deviceStatus, fmtTemp } from '../state/derived';

const ORDER: Record<string, number> = { light: 0, strip: 1, plug: 2, relay: 3, heat: 4, blind: 5, media: 6 };

/** Ett rum på hel skärm: foto, hela rummets ljus, och varje lampa med egen dimmer. */
export function Rum() {
  const s = useApp((x) => x);
  const id = query('id') ?? 'kok';
  const R = roomById(id);
  const [sel, setSel] = useState<string | null>(null);
  if (!R) return <div className="skarm lista-skarm"><p className="fotnot">Rummet finns inte.</p></div>;
  const lamps = roomLamps(s, id);
  const lv = roomLevel(s, lamps);
  const dv = allPlacements(s).filter((p) => p.room === id).sort((a, b) => (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9));
  const heat = dv.find((p) => p.kind === 'heat');
  const temp = heat && s.devices[heat.id] ? fmtTemp(s.devices[heat.id].reading ?? s.devices[heat.id].value) : null;
  const own = !!s.photos[id];
  const pick = async (f?: File) => {
    if (!f) return;
    try { if (setRoomPhoto(id, await shrinkPhoto(f))) toast(`Nytt foto för ${R.name}.`); }
    catch { toast('Fotot gick inte att läsa. Prova ett annat.'); }
  };

  return (
    <div className="skarm rum-skarm">
      <header className="rum-hero">
        <LjusBild s={s} room={id} />
        <div className="rum-hero-tona" aria-hidden="true" />
        <button className="rum-tillbaka" onClick={() => back('/')} aria-label="Tillbaka till Hem"><Icon name="back" size={22} stroke={1.8} /></button>
        <div className="rum-foto-knappar">
          {own && ROOM_PHOTO[id] && <button className="rum-fotoknapp" onClick={() => setRoomPhoto(id, null)}>Agirs bild</button>}
          <label className="rum-fotoknapp">
            <Icon name="camera" size={16} stroke={1.8} />{own ? 'Byt foto' : 'Ta eget foto'}
            <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
        <div className="rum-hero-text">
          <span className="hem4-rad">{[R.area, temp, lamps.length ? `${lv.lit} av ${lamps.length} tända` : null].filter(Boolean).join(' · ')}</span>
          <h1>{R.name}</h1>
        </div>
      </header>

      {lamps.length > 0 && (
        <div className="rum6-ljus glasyta">
          <div className="rum6-ljus-topp">
            <span className="rum6-ljus-text">
              <span className="sektion-liten">Allt ljus {R.def}</span>
              <span className={'rum6-ljus-varde' + (lv.on ? ' pa' : '')}>{lv.on ? `${lv.value} %` : 'Av'}</span>
            </span>
            <Kraft on={lv.on} size={48} label={lv.on ? `Släck allt ${R.def}` : `Tänd allt ${R.def}`} onClick={() => toggleRoom(s, lamps)} />
          </div>
          {lamps.some(isLightLike) && (
            <GlowSlider value={lv.on ? lv.value : 0} min={0} max={100} step={1} look="light" icon="light" label={`Allt ljus ${R.def}`}
              valueText={lv.on ? `${lv.value} procent` : 'släckt'} onChange={(v) => setRoomLevel(lamps, v)} />
          )}
        </div>
      )}

      <div className="enhetslista">
        {dv.map((p) => <Enhet key={p.id} p={p} s={s} onOpen={() => setSel(p.id)} />)}
      </div>

      {sel && <RoomModal room={id} sel={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function Enhet({ p, s, onOpen }: { p: Placement; s: AppState; onOpen: () => void }) {
  const d = s.devices[p.id];
  if (!d) return null;
  const topp = (varde: string, pa: boolean) => (
    <button className="enhetskort-topp" onClick={onOpen} aria-label={`${p.name}, ${varde}. Fler inställningar`}>
      <span className="enhetskort-namn">{p.name}</span>
      <span className={'enhetskort-varde' + (pa ? ' pa' : '')}>{varde}<Icon name="chevron" size={14} stroke={1.6} /></span>
    </button>
  );

  if (isLightLike(p)) {
    const tunable = p.kind === 'light' || p.kind === 'strip';
    return (
      <div className={'enhetskort' + (d.on ? ' is-on' : '')}>
        {topp(d.on ? `${d.value} %` : 'Av', d.on)}
        <div className="enhetskort-reglage">
          <Kraft on={d.on} label={`${p.name} ${d.on ? 'av' : 'på'}`} onClick={() => setDevice(p.id, { on: !d.on, value: d.value || 70 })} />
          <Dimmer value={d.value} on={d.on} tone={d.tone} label={p.name} onChange={(v) => setDevice(p.id, { on: true, value: v })} />
          {tunable && <TonKnapp tone={d.tone} label={`Ton ${p.name}`} onPick={(t) => setDevice(p.id, { tone: t })} />}
        </div>
      </div>
    );
  }
  if (p.kind === 'heat') {
    const off = !d.on || d.mode === 'off';
    const step = (x: number) => setDevice(p.id, { on: true, mode: d.mode === 'off' ? 'comfort' : d.mode, value: Math.min(28, Math.max(16, Math.round((d.value + x) * 2) / 2)) });
    return (
      <div className="enhetskort">
        {topp(off ? 'Av' : `${fmtTemp(d.reading ?? d.value)} → ${fmtTemp(d.value)}`, false)}
        <div className="enhetskort-reglage">
          <span className="enhetskort-stor">{fmtTemp(d.value)}</span>
          <div className="stegare">
            <button className="stegknapp" aria-label={`Sänk ${p.name}`} onClick={() => step(-0.5)}>−</button>
            <button className="stegknapp" aria-label={`Höj ${p.name}`} onClick={() => step(0.5)}>+</button>
          </div>
        </div>
      </div>
    );
  }
  if (p.kind === 'blind') {
    return (
      <div className="enhetskort">
        {topp(deviceStatus(p, s), false)}
        <div className="enhetskort-reglage">
          <Dimmer value={d.value} on min={0} label={`${p.name}, hur öppen`} onChange={(v) => setDevice(p.id, { on: true, value: v })} />
        </div>
      </div>
    );
  }
  const quick = p.kind === 'relay' || p.kind === 'plug' || p.kind === 'media';
  return (
    <div className="linje enhetsrad">
      <button className="linje-main" onClick={onOpen}>
        <span className="linje-namn">{p.name}</span>
        <span className="linje-status">{deviceStatus(p, s)}</span>
      </button>
      {quick ? <Switch on={d.on} label={`${p.name} ${d.on ? 'av' : 'på'}`} onToggle={() => setDevice(p.id, { on: !d.on })} />
        : <Icon name="chevron" size={16} stroke={1.6} className="linje-pil" />}
    </div>
  );
}

/** Fliken Rum: varje rum som ett stort foto med en glaspanel. Panelen tänder och släcker, fotot öppnar rummet. */
export function Rummen() {
  const s = useApp((x) => x);
  const P = allPlacements(s);
  const tanda = ROOMS.filter((r) => roomLevel(s, roomLamps(s, r.id)).on).length;
  return (
    <div className="skarm lista-skarm rummen">
      <Header title="Rum" noBack status={`${HOME.name} · ${ROOMS.length} rum · ${tanda ? `ljus i ${tanda}` : 'allt släckt'}`} />
      <div className="rumslista6">
        {ROOMS.map((r) => {
          const lamps = roomLamps(s, r.id);
          const lv = roomLevel(s, lamps);
          const dv = P.filter((p) => p.room === r.id);
          const heat = dv.find((p) => p.kind === 'heat');
          const temp = heat && s.devices[heat.id] ? fmtTemp(s.devices[heat.id].reading ?? s.devices[heat.id].value) : null;
          const warn = dv.find((p) => { const d = s.devices[p.id]; return d && ((p.kind === 'window' && !d.on) || (p.kind === 'leak' && d.alert)); });
          return (
            <div key={r.id} className={'rumskort6' + (lv.on ? ' is-on' : '') + (warn ? ' varn' : '')}>
              <button className="rumskort6-foto" onClick={() => go(`/rum?id=${r.id}`)} aria-label={`Öppna ${r.name}`}><LjusBild s={s} room={r.id} /></button>
              <div className="rumskort6-panel glasyta">
                <span className="hero-text">
                  <span className="hero-namn">{r.name}</span>
                  <span className="hero-sub">{warn ? (warn.kind === 'window' ? 'Fönster öppet' : 'Läcka!') : [lamps.length ? (lv.on ? `Tänt ${lv.value} %` : 'Släckt') : null, temp, `${dv.length} enheter`].filter(Boolean).join(' · ')}</span>
                </span>
                {lamps.length > 0 && <Switch on={lv.on} label={lv.on ? `Släck allt ${r.def}` : `Tänd allt ${r.def}`} onToggle={() => toggleRoom(s, lamps)} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
