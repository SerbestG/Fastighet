import { useEffect, useRef, useState } from 'react';
import { useCloud } from '../cloud';
import { startTittare, type KameraInfo, type Tittare } from '../cloud/kamera';
import { createPortal } from 'react-dom';
import type { ChargeMode, HeatMode } from '../devices/types';
import { isDimmable, roomById } from '../home/model';
import { circadian, TONE_OPTIONS, TONES, toneOf } from '../home/tones';
import { actionLabel, allPlacements, can, kameraNejText, isDemoDevice, lasVisning, paminnFonster, buttonBinding, placement, setDevice, tryckLas, useApp } from '../state/store';
import { go } from '../router';
import { clock, devicePower, fmtKw, fmtNum, fmtTemp, cheapestWindow } from '../state/derived';
import { GlowSlider } from './GlowSlider';
import { Icon } from './Icon';
import { Pills, Switch } from './ui';
import { toast } from './toast';

const HEAT_OPTS: { id: HeatMode; label: string; dot: string }[] = [
  { id: 'comfort', label: 'Komfort', dot: '#FFB46E' }, { id: 'eco', label: 'Eko', dot: '#2CC56F' }, { id: 'off', label: 'Av', dot: '#6C6E72' },
];
const CHARGE_OPTS: { id: ChargeMode; label: string; dot: string }[] = [
  { id: 'smart', label: 'Smart', dot: '#2CC56F' }, { id: 'now', label: 'Ladda nu', dot: '#E6CFA6' }, { id: 'pause', label: 'Paus', dot: '#6C6E72' },
];

const TIMERS = [0, 15, 30, 60];
const timerLabel = (m: number) => (m === 0 ? 'Ingen timer' : m < 60 ? `${m} min` : `${m / 60} tim`);

/** Liten timerknapp i kortets hörn: tryck för att stega 15 min → 30 min → 1 tim → av. */
function TimerChip({ until, onSet }: { until?: number; onSet: (at: number | undefined) => void }) {
  const left = until ? Math.max(0, Math.round((until - Date.now()) / 60000)) : 0;
  const next = () => {
    const cur = TIMERS.findIndex((m) => m >= left && left > 0);
    const m = TIMERS[(cur < 0 ? 0 : cur) + 1] ?? 0;
    onSet(m ? Date.now() + m * 60000 : undefined);
    toast(m ? `Stängs av ${clock(Date.now() + m * 60000)}.` : 'Timern är borttagen.');
  };
  return (
    <button className={'timerchip tryck' + (until ? ' is-on' : '')} onClick={next} aria-label={until ? `Timer, av ${clock(until)}. Tryck för att ändra.` : 'Sätt timer'}>
      <Icon name="timer" size={15} stroke={1.8} />{until ? `Av ${clock(until)}` : 'Timer'}
    </button>
  );
}

const cheapWindow = () => { const c = cheapestWindow(); return `${c.when} ${c.label}`; };

export function DeviceSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const s = useApp((x) => x);
  const p = placement(id, s);
  const d = s.devices[id];
  const [live, setLive] = useState(false);
  if (!p || !d) return null;
  const set = (patch: Parameters<typeof setDevice>[1]) => setDevice(id, patch);
  const since = d.changedAt ? clock(d.changedAt) : null;

  const timed = ['light', 'strip', 'plug', 'relay'].includes(p.kind);
  const head = (
    <div className="ark-huvud">
      <div className="ark-titlar">
        <span className="ark-kicker">{roomById(p.room)?.name}{p.product ? ` · ${p.product}` : ''}</span>
        <span className="ark-namn">{p.name}</span>
      </div>
      <div className="ark-hornet">
        {timed && d.on && <TimerChip until={d.timerUntil} onSet={(at) => set({ timerUntil: at })} />}
        <button className="stang" onClick={onClose} aria-label="Stäng"><Icon name="close" size={16} stroke={1.5} /></button>
      </div>
    </div>
  );

  if (isDimmable(p)) {
    const t = toneOf(d.tone);
    const v = d.on ? d.value : 0;
    return (
      <>
        {head}
        <div className="stor-rad">
          <span className="stor-siffra" aria-live="polite">{d.on ? d.value : 'Av'}{d.on && <span className="enhet"> %</span>}</span>
          <button className="kraft tryck" role="switch" aria-checked={d.on} aria-label={p.name} onClick={() => set({ on: !d.on, value: d.value || 70 })}
            style={d.on ? { background: t.hex, color: '#2A1A08', boxShadow: `0 0 26px rgba(${t.rgb},0.5)` } : undefined}>
            <Icon name="power" size={22} stroke={2.2} />
          </button>
        </div>
        <GlowSlider value={v} min={0} max={100} step={1} look="light" tone={t} icon="sun" label="Ljusstyrka" valueText={v ? `${v} procent` : 'Av'}
          onChange={(x) => (x <= 0 ? set({ on: false }) : set({ on: true, value: x }))} />
        <Pills label="Ljusfärg" options={TONE_OPTIONS} value={d.tone ?? 'warm'} onPick={(tone) => {
          set({ tone, on: true, value: d.value || 70 });
          if (tone === 'auto') toast(`Dygnsrytm: ${TONES[circadian()].label.toLowerCase()} just nu, varmare mot kvällen.`);
        }} />
      </>
    );
  }

  if (p.kind === 'relay' || p.kind === 'plug') {
    const kw = devicePower(p, s.devices);
    const fan = p.name.toLowerCase().includes('fläkt');
    return (
      <>
        {head}
        <div className="stor-rad">
          <span className="stor-siffra" aria-live="polite">{d.on ? 'På' : 'Av'}</span>
          <span className="stor-cap">{d.on ? (p.kind === 'plug' ? `Drar ${fmtKw(kw)}` : fan ? 'Fläkten går' : 'Strömmen är på') : d.changedAt ? `Av sedan ${clock(d.changedAt)}` : 'Tryck för att slå på'}</span>
          <button className="kraft tryck" role="switch" aria-checked={d.on} aria-label={p.name} onClick={() => set({ on: !d.on })}
            style={d.on ? { background: '#FFFFFF', color: '#18191B', boxShadow: '0 0 26px rgba(255,255,255,0.35)' } : undefined}>
            <Icon name="power" size={22} stroke={2.2} />
          </button>
        </div>
        <span className="mini-label">STÄNG AV OM</span>
        <div className="snabbrad">
          {TIMERS.slice(1).map((m) => (
            <button key={m} className="pill tryck" onClick={() => { set({ on: true, timerUntil: Date.now() + m * 60000 }); toast(`${p.name} stängs av ${clock(Date.now() + m * 60000)}.`); }}>{timerLabel(m)}</button>
          ))}
        </div>
      </>
    );
  }

  if (p.kind === 'motion') {
    const recent = d.lastMotion && Date.now() - d.lastMotion < 90000;
    const DELAYS = ['1', '2', '5', '15'].map((id) => ({ id, label: `${id} min`, dot: '#E6CFA6' }));
    return (
      <>
        {head}
        <div className="stor-rad">
          <span className="stor-siffra mellan-siffra" aria-live="polite">{recent ? 'Rörelse nu' : d.lastMotion ? clock(d.lastMotion) : 'Ingen rörelse'}</span>
          <span className="stor-cap">{d.lux ?? '–'} lux · batteri {d.battery ?? 100} %</span>
        </div>
        <div className="rad inre ark-rad">
          <span className="rad-text"><span className="rad-titel">Tänd rummet vid rörelse</span><span className="rad-sub">Bara när det är mörkt · nattljus 23–06</span></span>
          <Switch on={d.on} label="Tänd rummet vid rörelse" onToggle={() => set({ on: !d.on })} />
        </div>
        {d.on && <Pills label="Släck efter" options={DELAYS} value={String(d.value)} onPick={(v) => set({ value: Number(v) })} />}
      </>
    );
  }

  if (p.kind === 'button') {
    const bind = buttonBinding(id);
    return (
      <>
        {head}
        <span className="ark-text">Ett tryck: {actionLabel(bind.single)} · Dubbelklick: {actionLabel(bind.double)} · Långt tryck: {actionLabel(bind.long)} · batteri {d.battery ?? 100} %</span>
        <button className="knapp-acc tryck" onClick={() => go('/knappar')}>Ändra vad knappen gör</button>
      </>
    );
  }

  if (p.kind === 'heat') {
    const mode = (d.mode as HeatMode) ?? 'comfort';
    const off = mode === 'off' || !d.on;
    return (
      <>
        {head}
        <div className="stor-rad">
          <span className="stor-siffra" aria-live="polite">{off ? 'Av' : fmtTemp(d.value)}</span>
          <span className="stor-cap" style={{ color: mode === 'eco' ? '#2CC56F' : undefined }}>
            {off ? 'Golvvärmen är avstängd' : mode === 'eco' ? `Nu ${fmtTemp(d.reading ?? d.value)} · Eko${p.id in s.ecoSank ? ' · sänkt 1° för dyr el' : ' · sänker 1° när elen är dyr'}` : `Nu ${fmtTemp(d.reading ?? d.value)} · samma värme hela dygnet`}
          </span>
        </div>
        <GlowSlider value={d.value} min={15} max={30} step={0.5} look="heat" icon="heat" label="Temperatur" valueText={`${fmtNum(d.value)} grader`}
          onChange={(x) => set({ value: x, on: true, mode: mode === 'off' ? 'comfort' : mode })} />
        <Pills label="Läge" options={HEAT_OPTS} value={off ? 'off' : mode}
          onPick={(m) => set({ mode: m, on: m !== 'off', value: m === 'eco' ? Math.min(d.value, 19.5) : m === 'comfort' && d.value < 20.5 ? 21.5 : d.value })} />
      </>
    );
  }

  if (p.kind === 'charger') {
    const mode = (d.mode as ChargeMode) ?? 'smart';
    const cap = !d.on ? 'Ingen bil ansluten' : d.charging ? `Laddar nu${d.power ? ` · ${fmtKw(d.power)}` : ''}` : mode === 'smart' ? `Laddar ${cheapWindow()}, när elen är billigast` : 'Laddningen är pausad';
    return (
      <>
        {head}
        <div className="stor-rad">
          <span className="stor-siffra" aria-live="polite">{d.value}<span className="enhet"> %</span></span>
          <span className="stor-cap" style={{ color: mode === 'pause' || !d.on ? undefined : '#2CC56F' }}>{cap}</span>
        </div>
        <GlowSlider value={d.value} min={50} max={100} step={5} look="charge" icon="bolt" label="Laddgräns" valueText={`${d.value} procent`}
          onChange={(x) => set({ value: x })} />
        <Pills label="Laddläge" options={CHARGE_OPTS} value={mode} onPick={(m) => set({ mode: m })} />
      </>
    );
  }

  if (p.kind === 'blind' || p.kind === 'media') {
    const isBlind = p.kind === 'blind';
    const v = d.value;
    return (
      <>
        {head}
        <div className="intervall">
          <Switch on={d.on} label={p.name} onToggle={() => set({ on: !d.on })} />
          <div className="intervall-reglage">
            <GlowSlider value={v} min={0} max={100} step={1} look="plain" icon={isBlind ? 'blinds' : 'media'} label={isBlind ? 'Öppen' : 'Volym'} valueText={`${v} procent`}
              onChange={(x) => set({ value: x, on: true })} />
          </div>
          <span className="intervall-varde">{v}%</span>
        </div>
        {isBlind && (
          <div className="snabbrad">
            <button className="pill tryck" onClick={() => set({ on: true, value: 0 })}>Stäng</button>
            <button className="pill tryck" onClick={() => set({ on: true, value: 50 })}>Halvvägs</button>
            <button className="pill tryck" onClick={() => set({ on: true, value: 100 })}>Öppna</button>
          </div>
        )}
      </>
    );
  }

  // Lås, kamera, läckagevakt, fönster: status + en tydlig handling.
  let status = '';
  let action = '';
  let run = () => {};
  if (p.kind === 'lock') {
    // Bara låset självt säger om dörren är låst: begärt, bekräftat och senast kända läge hålls isär.
    const v = lasVisning(id, s);
    status = v.lage === 'last' ? `Låst${since ? ` sedan ${since}` : ''}. Agir låser igen två minuter efter att den låsts upp.`
      : v.lage === 'olast' ? (s.autoLockAt ? `Olåst. Låses automatiskt ${clock(s.autoLockAt)}.` : 'Olåst.')
      : v.lage === 'laser' ? 'Låser… Väntar på att låset bekräftar.'
      : v.lage === 'laserUpp' ? 'Låser upp… Väntar på att låset bekräftar.'
      : v.lage === 'offline' ? `Ingen kontakt med låset just nu.${v.senast === null ? '' : ` Senast ${v.senast ? 'låst' : 'olåst'}.`}`
      : `Läget är inte bekräftat av låset.${v.senast === null ? '' : ` Senast kända: ${v.senast ? 'låst' : 'olåst'}.`}`;
    action = v.atgard;
    run = () => tryckLas(id);
  } else if (p.kind === 'camera') {
    status = d.stream ? 'Ansluten via Home Assistant.' : d.on ? 'Livebilden visar kameran, eller en telefon i hushållet som används som kamera.' : 'Kameran är inte ansluten.';
    action = 'Öppna livebild';
    run = () => setLive(true);
  } else if (p.kind === 'leak') {
    status = d.alert ? 'Vatten upptäckt!' : d.on ? `Torrt. Inga läckor.${typeof d.battery === 'number' && !isDemoDevice(p.id) ? ` Batteri ${d.battery} %.` : ''}` : 'Vattnet är avstängt.';
    action = d.on ? 'Stäng vattnet' : 'Slå på vattnet';
    run = () => set({ on: !d.on, alert: false });
  } else if (p.kind === 'window') {
    status = d.on ? 'Stängt.' : `Öppet${since ? ` sedan ${since}` : ''}.${allPlacements(s).some((x) => x.room === p.room && x.kind === 'heat') ? ' Golvvärmen i rummet pausas tills det stängs.' : ''}`;
    action = d.on ? 'Påminn om det öppnas' : 'Påminn mig om 15 min';
    run = () => { paminnFonster(p.id, d.on ? 'oppnas' : 'om15'); toast(d.on ? 'Jag säger till om fönstret öppnas.' : `Jag påminner dig ${clock(Date.now() + 15 * 60000)} om det fortfarande står öppet.`); };
  }

  return (
    <>
      {head}
      <span className="ark-text">{status}</span>
      <button className="knapp-acc tryck" onClick={run}>{action}</button>
      {live && createPortal(<CameraLive onClose={() => setLive(false)} name={p.name} stream={d.stream} />, document.body)}
    </>
  );
}

type LiveProps = { onClose: () => void; name: string; stream?: string; startCam?: string; autoPrata?: boolean };
/** Livebilden – bara för den som har kamerabehörighet (spärras även i molnet). */
export function CameraLive(props: LiveProps) {
  if (!can('kamera')) {
    return createPortal(
      <div className="kamera" role="dialog" aria-modal="true" aria-label="Kamera">
        <div className="konto-block" style={{ margin: 'auto', maxWidth: 360 }}>
          <p className="konto-text" style={{ color: '#fff' }}>{kameraNejText()}</p>
          <button className="knapp-fylld" onClick={props.onClose} autoFocus>Stäng</button>
        </div>
      </div>, document.body);
  }
  return <CameraLiveInner {...props} />;
}
function CameraLiveInner({ onClose, name, stream: haStream, startCam, autoPrata }: LiveProps) {
  const cloud = useCloud();
  const [kameror, setKameror] = useState<KameraInfo[]>([]);
  const [vald, setVald] = useState<string | null>(startCam ?? (haStream ? 'ha' : null));
  const [status, setStatus] = useState('');
  const [tid, setTid] = useState(Date.now());
  const [lyssna, setLyssna] = useState(false);
  const [prat, setPrat] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const tittare = useRef<Tittare | null>(null);
  // Ett tillstånd (inte bara ref) så att livebilden startar så fort uppkopplingen är klar.
  const [redo, setRedo] = useState(false);

  useEffect(() => { const t = window.setInterval(() => setTid(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  // Telefoner i hushållet som sänder just nu.
  useEffect(() => {
    if (!cloud.household) return;
    let stopp = false;
    startTittare((k) => { if (!stopp) setKameror(k); }).then((t) => { if (stopp) t.stop(); else { tittare.current = t; setRedo(true); } }).catch(() => setStatus('Kunde inte nå Agir-molnet.'));
    return () => { stopp = true; tittare.current?.stop(); tittare.current = null; };
  }, [cloud.household?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!vald && !haStream && kameror.length) setVald(kameror[0].camId); }, [kameror]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { void tittare.current?.prata(false); }, []);
  useEffect(() => {
    if (!vald || vald === 'ha' || !tittare.current) return;
    setPrat(false);
    let pratStartat = false;
    tittare.current.titta(vald, (st, msg) => {
      setStatus(msg);
      // Svarar man på ringklockan börjar man prata direkt.
      if (st && autoPrata && !pratStartat) { pratStartat = true; void tittare.current?.prata(true).then((ok) => { if (ok) { setPrat(true); setLyssna(true); } }); }
      if (video.current) { video.current.srcObject = st; if (st) void video.current.play().catch(() => {}); }
    });
  }, [vald, redo]); // eslint-disable-line react-hooks/exhaustive-deps

  const kam = kameror.find((k) => k.camId === vald);
  const titel = vald === 'ha' ? name : kam?.name ?? name;
  const spara = () => {
    const v = video.current;
    if (!v || !v.videoWidth) { toast('Ingen bild att spara än.'); return; }
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    const a = document.createElement('a'); a.href = c.toDataURL('image/jpeg', 0.85); a.download = `agir-${titel.toLowerCase().replace(/\W+/g, '-')}-${new Date().toISOString().slice(0, 16).replace(':', '')}.jpg`; a.click();
  };
  return (
    <div className="kamera in" role="dialog" aria-modal="true" aria-label={`Livebild: ${titel}`}>
      <div className="kamera-bild">
        {vald === 'ha' && haStream && <img className="kamera-media" src={haStream} alt={`Livebild från ${name}`} />}
        {vald && vald !== 'ha' && <video ref={video} className="kamera-media" playsInline muted={!lyssna} autoPlay />}
        <span className="kamera-live"><span className="rec" aria-hidden="true" />{vald ? 'LIVE' : 'INGEN BILD'} · {titel}</span>
        <span className="kamera-tid">{clock(tid)}</span>
        {(!vald || (vald !== 'ha' && status !== 'Live')) && (
          <span className="kamera-tom">{vald ? status : cloud.household
            ? 'Ingen kamera sänder just nu. Öppna Mer → Använd telefonen som kamera på en annan telefon.'
            : 'Ingen kamera ansluten. Koppla in Home Assistant, eller logga in och använd en telefon som kamera.'}</span>
        )}
      </div>
      {(kameror.length > 1 || (haStream && kameror.length > 0)) && (
        <div className="kamera-val" role="group" aria-label="Välj kamera">
          {haStream && <button className={'pill tryck' + (vald === 'ha' ? ' is-on' : '')} onClick={() => setVald('ha')}>{name}</button>}
          {kameror.map((k) => <button key={k.camId} className={'pill tryck' + (vald === k.camId ? ' is-on' : '')} onClick={() => setVald(k.camId)}>{k.name}</button>)}
        </div>
      )}
      <div className="kamera-knappar">
        {vald && vald !== 'ha' && status === 'Live' && (
          <>
            <button className={'pill tryck' + (lyssna ? ' is-on' : '')} aria-pressed={lyssna} onClick={() => setLyssna(!lyssna)}><Icon name="media" size={16} />{lyssna ? 'Ljud på' : 'Lyssna'}</button>
            <button className={'pill tryck' + (prat ? ' is-on' : '')} aria-pressed={prat} onClick={async () => {
              const ok = await tittare.current?.prata(!prat);
              if (ok === false) { toast('Appen fick inte använda mikrofonen.'); return; }
              setPrat(!prat); if (!prat) setLyssna(true);
            }}><Icon name="mic" size={16} />{prat ? 'Pratar …' : 'Prata'}</button>
          </>
        )}
        {vald && vald !== 'ha' && <button className="pill tryck" onClick={spara}><Icon name="camera" size={16} />Bild</button>}
        <button className="pill tryck is-on" onClick={onClose}>Stäng</button>
      </div>
    </div>
  );
}
