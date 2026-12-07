import { useState } from 'react';
import { RoomModal } from '../components/RoomModal';
import { Icon, type IconName } from '../components/Icon';
import { Header, Switch } from '../components/ui';
import { GlowSlider } from '../components/GlowSlider';
import { Dimmer, Kraft, roomLamps, roomLevel, setRoomLevel, toggleRoom, TonKnapp } from '../components/Ljus';
import { HOME, isLightLike, roomById, ROOMS, type Placement } from '../home/model';
import { ROOM_PHOTO, shrinkPhoto } from '../home/photos';
import { LjusBild } from '../components/LjusBild';
import { delat } from '../components/atmos/useHall';
import { EnhetsBubblor } from '../components/EnhetsBubblor';
import { toast } from '../components/toast';
import { back, go, query } from '../router';
import { allPlacements, applyScene, homeScenes, setDevice, setRoomPhoto, useApp, type AppState } from '../state/store';
import { vantarPa, vantarPaNagon } from '../state/visning';
import { deviceStatus, fmtTemp } from '../state/derived';

const tidText = (t: string) => (t.startsWith('time:') ? t.slice(5) : t === 'sunset' ? 'solnedgång' : t === 'sunrise' ? 'soluppgång' : '');

/** En lampa som ett litet kort: tryck väljer den (reglaget nedanför styr den), vippan tänder och släcker. */
function LampRuta({ vald, pa, vantar, namn, sub, varde, onVal, onToggle, label }: { vald: boolean; pa: boolean; vantar: boolean; namn: string; sub: string; varde: string; onVal: () => void; onToggle: () => void; label: string }) {
  return (
    <div className={'lampruta' + (vald ? ' vald' : '') + (pa ? ' is-on' : '')}>
      <button className="lampruta-val" onClick={onVal} aria-pressed={vald} aria-label={`Styr ${namn} med reglaget`}>
        <span className="lampruta-varde">{vantar ? 'Väntar…' : varde}</span>
        <span className="lampruta-namn">{namn}</span>
        <span className="lampruta-sub">{vantar ? 'Väntar på bekräftelse' : sub}</span>
      </button>
      <span className="lampruta-vippa"><Switch on={pa} label={label} onToggle={onToggle} /></span>
    </div>
  );
}

const ORDER: Record<string, number> = { light: 0, strip: 1, plug: 2, relay: 3, heat: 4, blind: 5, media: 6 };

/** Ett rum på hel skärm: foto, klimat, lamporna som kort med ett gemensamt reglage, övriga enheter, och rummets scener och scheman. */
export function Rum() {
  const s = useApp((x) => x);
  const id = query('id') ?? 'kok';
  const R = roomById(id);
  const [sel, setSel] = useState<string | null>(null);
  const [vald, setVald] = useState<string>('alla');
  if (!R) return <div className="skarm lista-skarm"><p className="fotnot">Rummet finns inte.</p></div>;
  const lamps = roomLamps(s, id);
  const lv = roomLevel(s, lamps);
  const dv = allPlacements(s).filter((p) => p.room === id).sort((a, b) => (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9));
  const heat = dv.find((p) => p.kind === 'heat');
  const temp = heat && s.devices[heat.id] ? fmtTemp(s.devices[heat.id].reading ?? s.devices[heat.id].value) : null;
  const own = !!s.photos[id];
  const ids = new Set(dv.map((p) => p.id));
  const ovriga = dv.filter((p) => !lamps.includes(p));
  const valdLampa = vald !== 'alla' ? lamps.find((l) => l.id === vald) : undefined;
  const valdId = valdLampa ? valdLampa.id : lamps.length === 1 ? lamps[0].id : 'alla';
  const ensam = !valdLampa && lamps.length === 1 ? lamps[0] : undefined;
  const malLampa = valdLampa ?? ensam;
  const valdNiva = malLampa ? roomLevel(s, [malLampa]) : lv;
  const valdVantar = malLampa ? vantarPa(malLampa.id, s) : vantarPaNagon(lamps.map((l) => l.id), s);
  const scener = homeScenes(s).filter((sc) => Object.keys(sc.patches).some((x) => ids.has(x)));
  const scheman = s.schedules.filter((x) => x.targets.some((t) => ids.has(t)));
  const fonster = dv.filter((p) => p.kind === 'window' && s.devices[p.id]);
  const oppna = fonster.filter((p) => !s.devices[p.id].on).length;
  const lacka = dv.some((p) => p.kind === 'leak' && s.devices[p.id]?.alert);
  const hd = heat ? s.devices[heat.id] : undefined;
  const klimat: { namn: string; varde: string; ikon: IconName; varn?: boolean }[] = [
    ...(hd && hd.reading !== undefined && hd.reading !== null ? [{ namn: 'Inne nu', varde: fmtTemp(hd.reading), ikon: 'heat' as IconName }] : []),
    ...(hd ? [{ namn: hd.on && hd.mode !== 'off' ? 'Mål' : 'Värme', varde: hd.on && hd.mode !== 'off' ? fmtTemp(hd.value) : 'Av', ikon: 'sun' as IconName }] : []),
    ...(fonster.length ? [{ namn: fonster.length === 1 ? 'Fönster' : 'Fönster', varde: oppna ? `${oppna} öppet` : 'Stängt', ikon: 'window' as IconName, varn: oppna > 0 }] : []),
    ...(dv.some((p) => p.kind === 'leak') ? [{ namn: 'Vatten', varde: lacka ? 'Läcka!' : 'Torrt', ikon: 'leak' as IconName, varn: lacka }] : []),
  ];
  const pick = async (f?: File) => {
    if (!f) return;
    try { if (setRoomPhoto(id, await shrinkPhoto(f))) toast(`Nytt foto för ${R.name}.`); }
    catch { toast('Fotot gick inte att läsa. Prova ett annat.'); }
  };

  return (
    <div className="skarm rum-skarm rum7">
      <header className="rum7-topp">
        <button className="rum7-rund tryck" onClick={() => back('/')} aria-label="Tillbaka till Hem"><Icon name="back" size={20} stroke={1.8} /></button>
        <h1>{R.name}</h1>
        <label className="rum7-rund tryck" aria-label={own ? `Byt foto för ${R.name}` : `Ta eget foto av ${R.name}`}>
          <Icon name="camera" size={19} stroke={1.8} />
          <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </header>
      <div className={'rum7-foto' + (own ? ' eget' : '')} style={delat(`rum-${id}`)}>
        <LjusBild s={s} room={id} />
        <EnhetsBubblor s={s} rum={id} enheter={dv} onOpen={setSel} />
        {own && ROOM_PHOTO[id] && <button className="rum7-agirsbild glasyta" onClick={() => setRoomPhoto(id, null)}>Agirs bild</button>}
      </div>

      <div className="rum7-ark">
      <div className="rum7-info">{[R.area, temp, `${dv.length} enheter`, lamps.length ? `${lv.lit} av ${lamps.length} tända` : null].filter(Boolean).join(' · ')}</div>

      {klimat.length > 0 && (
        <div className="rum6-klimat" aria-label="Klimat">
          {klimat.map((k) => (
            <span key={k.namn} className={'klimatchip glasyta' + (k.varn ? ' varn' : '')}>
              <Icon name={k.ikon} size={16} stroke={1.9} /><span className="klimatchip-text"><b>{k.varde}</b><span>{k.namn}</span></span>
            </span>
          ))}
        </div>
      )}

      {lamps.length > 0 && (
        <>
          <div className="sektion-rubrik"><span>Belysning</span><span className="sektion-not">{lamps.length > 1 ? `${lv.lit} av ${lamps.length} tända` : null}</span></div>
          <div className="lamprutor">
            {lamps.length > 1 && (
              <LampRuta vald={valdId === 'alla'} pa={lv.on} vantar={vantarPaNagon(lamps.map((l) => l.id), s)} namn="Alla" sub={R.name}
                varde={lv.on ? `${lv.value} %` : 'Av'} onVal={() => setVald('alla')} onToggle={() => toggleRoom(s, lamps)}
                label={lv.on ? `Släck allt ${R.def}` : `Tänd allt ${R.def}`} />
            )}
            {lamps.map((p) => {
              const d = s.devices[p.id];
              if (!d) return null;
              return (
                <LampRuta key={p.id} vald={valdId === p.id} pa={d.on} vantar={vantarPa(p.id, s)} namn={p.name} sub={deviceStatus(p, s)}
                  varde={d.on ? (isLightLike(p) ? `${d.value} %` : 'På') : 'Av'} onVal={() => setVald(p.id)}
                  onToggle={() => setDevice(p.id, { on: !d.on, ...(isLightLike(p) ? { value: d.value || 70 } : {}) })} label={`${p.name} ${d.on ? 'av' : 'på'}`} />
              );
            })}
          </div>

          <div className="rum6-ljus glasyta">
            <div className="rum6-ljus-topp">
              <span className="rum6-ljus-text">
                <span className="sektion-liten">{malLampa ? malLampa.name : `Allt ljus ${R.def}`}</span>
                <span className={'rum6-ljus-varde' + (valdNiva.on ? ' pa' : '')}>{valdVantar ? 'Väntar…' : valdNiva.on ? `${valdNiva.value} %` : 'Av'}</span>
              </span>
              <span className="rum6-ljus-knappar">
                {malLampa && (malLampa.kind === 'light' || malLampa.kind === 'strip') && (
                  <TonKnapp tone={s.devices[malLampa.id]?.tone} label={`Ton ${malLampa.name}`} onPick={(t) => setDevice(malLampa.id, { tone: t })} />
                )}
                {malLampa && <button className="hem6-rund" aria-label={`${malLampa.name}, fler inställningar`} onClick={() => setSel(malLampa.id)}><Icon name="gear" size={18} stroke={1.8} /></button>}
              </span>
            </div>
            {(malLampa ? isLightLike(malLampa) : lamps.some(isLightLike)) && (
              <GlowSlider value={valdNiva.on ? valdNiva.value : 0} min={0} max={100} step={1} look="light" icon="light" label={malLampa ? malLampa.name : `Allt ljus ${R.def}`}
                valueText={valdNiva.on ? `${valdNiva.value} procent` : 'släckt'}
                onChange={(v) => (malLampa ? setDevice(malLampa.id, { on: v > 0, value: Math.max(1, v) }) : setRoomLevel(lamps, v))} />
            )}
          </div>
        </>
      )}

      {ovriga.length > 0 && (
        <>
          <div className="sektion-rubrik"><span>Enheter</span></div>
          <div className="enhetslista">
            {ovriga.map((p) => <Enhet key={p.id} p={p} s={s} onOpen={() => setSel(p.id)} />)}
          </div>
        </>
      )}

      <div className="sektion-rubrik"><span>Scener och schema</span><button className="textknapp" onClick={() => go('/automation')}>Styrning</button></div>
      {scener.length > 0 ? (
        <div className="hem5-scener rum6-scener" role="group" aria-label={`Scener som rör ${R.def}`}>
          {scener.map((sc) => (
            <button key={sc.id} className={'scenchip' + (s.scene === sc.id ? ' is-on' : '')} aria-pressed={s.scene === sc.id} onClick={() => applyScene(sc)}>
              <span className="scenchip-prick" style={{ background: sc.dot }} aria-hidden="true" />{sc.label}
            </button>
          ))}
        </div>
      ) : <p className="rum6-tom">Ingen scen styr {R.def} än.</p>}
      {scheman.length > 0 && (
        <div className="rum6-scheman glasyta">
          {scheman.map((x) => (
            <button key={x.id} className="rum6-schema" onClick={() => go('/schema')}>
              <Icon name="clock" size={18} stroke={1.8} />
              <span className="hero-text"><span className="rum6-schema-namn">{x.name}</span><span className="rum6-schema-sub">{x.on ? 'Aktivt' : 'Pausat'} · {tidText(x.start)}{x.stop ? `–${tidText(x.stop)}` : ''}</span></span>
              <Icon name="chevron" size={16} stroke={2} className="meny-rad-pil" />
            </button>
          ))}
        </div>
      )}

      </div>
      {sel && <RoomModal room={id} sel={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function Enhet({ p, s, onOpen }: { p: Placement; s: AppState; onOpen: () => void }) {
  const d = s.devices[p.id];
  if (!d) return null;
  const vantar = vantarPa(p.id, s);
  const topp = (varde0: string, pa: boolean) => { const varde = vantar ? 'Väntar på bekräftelse' : varde0; return (
    <button className="enhetskort-topp" onClick={onOpen} aria-label={`${p.name}, ${varde}. Fler inställningar`}>
      <span className="enhetskort-namn">{p.name}</span>
      <span className={'enhetskort-varde' + (pa ? ' pa' : '')}>{varde}<Icon name="chevron" size={14} stroke={1.6} /></span>
    </button>
  ); };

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
        <span className="linje-status">{vantar ? 'Väntar på bekräftelse' : deviceStatus(p, s)}</span>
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
              <button className="rumskort6-foto" style={delat(`rum-${r.id}`)} onClick={() => go(`/rum?id=${r.id}`)} aria-label={`Öppna ${r.name}`}><LjusBild s={s} room={r.id} /></button>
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
