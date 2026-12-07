import { useState } from 'react';
import { PlanScreen } from '../components/PlanScreen';
import { RoomModal } from '../components/RoomModal';
import { Header, Pills, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { ALARM_MODES } from '../home/scenes';
import { ROOMS, type Placement } from '../home/model';
import { REGIONS } from '../live';
import { go } from '../router';
import { allPlacements, applyScene, homeScenes, lasVisning, setSimulera, sceneById, setAlarm, setDevice, tryckLas, useApp, type AppState } from '../state/store';
import { arUppmatt, cheapestWindow, devicePower, deviceStatus, effektDelad, fmtKw, fmtNum, fmtTemp, indoorTemp, priceHours, totalPower } from '../state/derived';
import { insikter, PERIOD_NAMN, sammanfatta, useEnergiLogg, type Period } from '../energy';
import { Tal } from '../components/atmos/Tal';
import { Status } from '../components/atmos/Status';
import { Yta } from '../components/atmos/Yta';

/** Effekten just nu, delad i det enheterna själva mäter och det Agir uppskattar. Aldrig hopblandat. */
function EffektDelning({ s }: { s: AppState }) {
  const d = effektDelad(s);
  const tot = d.uppmatt + d.uppskattat || 1;
  return (
    <div className="at-effekt" role="img" aria-label={`${fmtKw(d.uppmatt)} uppmätt och ${fmtKw(d.uppskattat)} uppskattat just nu`}>
      <div className="at-effekt-band" aria-hidden="true">
        {d.uppmatt > 0 && <span className="uppmatt" style={{ width: `${(d.uppmatt / tot) * 100}%` }} />}
        <span className="uppskattat" style={{ width: `${(d.uppskattat / tot) * 100}%` }} />
      </div>
      <div className="at-effekt-text" aria-hidden="true">
        <Status lage="bekraftad">Uppmätt {fmtKw(d.uppmatt)}</Status>
        <Status lage="av">Uppskattat {fmtKw(d.uppskattat)}</Status>
      </div>
    </div>
  );
}

/** Huset i 3D – nås från Hem. */
export function Huset() {
  const s = useApp((x) => x);
  return (
    <PlanScreen ctx="hem" layer="hem"
      top={<Header title="Huset" backTo="/meny" backLabel="Mer" status={`${fmtTemp(indoorTemp(s))} inne · tryck på ett rum`} />}
      chips={<Pills label="Scener" options={homeScenes(s)} value={s.scene} onPick={(id) => applyScene(sceneById(id)!)} />}
    />
  );
}

/** Stor siffra i stil 4: heltal, liten decimal, enhet uppe till höger. */
function Siffra({ v, unit, sub, label }: { v: number; unit: string; sub: React.ReactNode; label: string }) {
  const [whole, dec] = fmtNum(Math.round(v * 10) / 10, 1).split(',');
  return (
    <div className="hem4-siffra" aria-label={label}>
      <span><Tal text={whole} /><small>,{dec ?? '0'}</small></span><sup>{unit}</sup>
      <span className="hem4-ute">{sub}</span>
    </div>
  );
}

function Rad({ namn, status, varn, onOpen, right }: { namn: string; status: string; varn?: boolean; onOpen: () => void; right?: React.ReactNode }) {
  return (
    <div className="linje">
      <button className="linje-main" onClick={onOpen}>
        <span className="linje-namn">{namn}</span>
        <span className={'linje-status' + (varn ? ' varn' : '')}>{status}</span>
      </button>
      {right ?? <Icon name="chevron" size={16} stroke={1.6} className="linje-pil" />}
    </div>
  );
}

function useSheet() {
  const [open, setOpen] = useState<{ room: string; sel: string | null } | null>(null);
  const show = (p: Placement) => setOpen({ room: p.room, sel: p.id });
  const el = open && <RoomModal room={open.room} sel={open.sel} onClose={() => setOpen(null)} />;
  return { show, el };
}

const roomName = (id: string) => ROOMS.find((r) => r.id === id)?.name ?? '';

/* ---------------- Klimat ---------------- */

export function Klimat() {
  const s = useApp((x) => x);
  const { show, el } = useSheet();
  const heats = allPlacements(s).filter((p) => p.kind === 'heat');
  const windows = allPlacements(s).filter((p) => p.kind === 'window');
  const eco = heats.some((p) => s.devices[p.id]?.mode === 'eco');
  const step = (p: Placement, d: number) => {
    const cur = s.devices[p.id];
    if (!cur) return;
    setDevice(p.id, { on: true, mode: cur.mode === 'off' ? 'comfort' : cur.mode, value: Math.min(28, Math.max(16, Math.round((cur.value + d) * 2) / 2)) });
  };
  return (
    <div className="skarm lista-skarm hem4">
      <Header title="Klimat" status={eco ? 'Smart värme · följer elpriset' : 'Komfort i alla rum'} />
      <Siffra v={indoorTemp(s)} unit="°" label={`${fmtTemp(indoorTemp(s))} inne`}
        sub={<>inne{s.outdoor !== null ? <><br />{fmtTemp(s.outdoor)} ute</> : <><br />ute: välj ort</>}</>} />
      <div className="linjer">
        {heats.map((p) => {
          const d = s.devices[p.id];
          const off = !d || !d.on || d.mode === 'off';
          return (
            <div key={p.id} className="linje">
              <button className="linje-main" onClick={() => show(p)}>
                <span className="linje-namn">{roomName(p.room).split(' ')[0]}</span>
                <span className="linje-status">{d ? `${fmtTemp(d.reading ?? d.value)}${off ? ' · av' : ` → ${fmtTemp(d.value)}`}` : '…'}</span>
              </button>
              <div className="stegare" role="group" aria-label={`Temperatur ${roomName(p.room)}`}>
                <button className="stegknapp" aria-label={`Sänk ${roomName(p.room)}`} onClick={() => step(p, -0.5)}>−</button>
                <button className="stegknapp" aria-label={`Höj ${roomName(p.room)}`} onClick={() => step(p, 0.5)}>+</button>
              </div>
            </div>
          );
        })}
        <Rad namn="Smart värme" status={eco ? 'Sänker 1° när elen är dyr' : 'Av'} onOpen={() => heats.forEach((p) => setDevice(p.id, { mode: eco ? 'comfort' : 'eco' }))}
          right={<Switch on={eco} label={eco ? 'Stäng av smart värme' : 'Slå på smart värme'} onToggle={() => heats.forEach((p) => setDevice(p.id, { mode: eco ? 'comfort' : 'eco' }))} />} />
        {windows.map((p) => <Rad key={p.id} namn={`${p.name} · ${roomName(p.room)}`} status={deviceStatus(p, s)} varn={!s.devices[p.id]?.on} onOpen={() => show(p)} />)}
      </div>
      {el}
    </div>
  );
}

/* ---------------- Energi ---------------- */

function PrisDiagram({ s }: { s: AppState }) {
  const { today, live } = priceHours();
  const c = cheapestWindow();
  const now = new Date().getHours();
  const max = Math.max(...today, 0.01);
  const inCheap = (h: number) => c.when !== 'i natt' && c.when !== 'i morgon' && (c.to > c.from ? h >= c.from && h < c.to : h >= c.from || h < c.to);
  return (
    <figure className="prisdiagram" aria-label={`Elpris idag. Nu ${fmtNum(today[now], 2)} kr per kWh. Billigast ${c.when} ${c.label}.`}>
      <div className="pris-staplar">
        {today.map((p, h) => (
          <span key={h} className={'pris-stapel' + (h === now ? ' nu' : '') + (inCheap(h) ? ' billig' : '') + (h < now ? ' forbi' : '')}
            style={{ height: `${Math.max(4, (p / max) * 100)}%` }} title={`${String(h).padStart(2, '0')}: ${fmtNum(p, 2)} kr`} />
        ))}
      </div>
      <div className="pris-axel"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      <figcaption className="pris-kalla">
        {live ? `Spotpris · ${s.region} · exkl. moms och nät` : `Uppskattat · typiskt dygn i ${s.region}`}
      </figcaption>
    </figure>
  );
}

const kwhText = (v: number) => (v < 10 ? fmtNum(Math.round(v * 10) / 10) : String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));

/** Förbrukning per period: bara tid då Agir följde huset, märkt uppmätt eller uppskattat. */
function Forbrukning() {
  const logg = useEnergiLogg();
  const [period, setPeriod] = useState<Period>('dag');
  const sum = sammanfatta(logg, period, Date.now());
  const max = Math.max(...sum.staplar.map((x) => x.kwh), 0.001);
  const ins = insikter(logg, Date.now());
  const fran = logg.start ? new Date(logg.start).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long' }) : '';
  const delar = [sum.uppmatt > 0 ? `${kwhText(sum.uppmatt)} kWh uppmätt` : '', sum.uppskattat > 0 ? `${kwhText(sum.uppskattat)} kWh uppskattat` : ''].filter(Boolean).join(' · ');
  return (
    <>
      <div className="sektion-rubrik">Förbrukning</div>
      <div className="hem4-scener" role="tablist" aria-label="Period">
        {(Object.keys(PERIOD_NAMN) as Period[]).map((p) => (
          <button key={p} role="tab" className={'scenknapp' + (period === p ? ' is-on' : '')} aria-selected={period === p} onClick={() => setPeriod(p)}>{PERIOD_NAMN[p]}</button>
        ))}
      </div>
      {sum.harData ? (
        <figure className="forbr" aria-label={`${PERIOD_NAMN[period]}: ${kwhText(sum.kwh)} kWh, ungefär ${Math.round(sum.kr)} kronor.`}>
          <div className="forbr-summa"><b>{kwhText(sum.kwh)}</b><span>kWh</span><em>{sum.krSpot ? '' : 'ca '}{Math.round(sum.kr)} kr</em></div>
          <div className="forbr-kalla">{delar}</div>
          <div className="pris-staplar forbr-staplar">
            {sum.staplar.map((x) => <span key={x.nyckel} className={'pris-stapel' + (x.harData ? '' : ' tom')} style={{ height: `${x.harData ? Math.max(4, (x.kwh / max) * 100) : 3}%` }} title={`${x.etikett}: ${x.harData ? `${kwhText(x.kwh)} kWh` : 'ingen data'}`} />)}
          </div>
          <div className="pris-axel"><span>{sum.staplar[0]?.etikett}</span><span>{sum.staplar[sum.staplar.length - 1]?.etikett}</span></div>
          <figcaption className="pris-kalla">
            Agir har följt huset {Math.round(sum.tackning * 100)} % av perioden, sedan {fran}. {sum.krSpot ? 'Kostnaden är spotpris exkl. moms och nät.' : 'Kostnaden bygger delvis på ett typiskt prisdygn.'}
          </figcaption>
        </figure>
      ) : (
        <p className="fotnot">Ingen förbrukning för perioden än. Agir räknar bara tid då huset följs, och visar inga påhittade siffror.</p>
      )}
      {ins.length > 0 && <>
        <div className="sektion-rubrik">Insikter</div>
        <div className="insikter">{ins.map((x) => <p key={x.id}>{x.text}</p>)}</div>
      </>}
    </>
  );
}

export function Energi() {
  const s = useApp((x) => x);
  const { show, el } = useSheet();
  const { today } = priceHours();
  const now = today[new Date().getHours()];
  const c = cheapestWindow();
  const P = allPlacements(s);
  const charger = P.find((p) => p.kind === 'charger');
  const heats = P.filter((p) => p.kind === 'heat');
  const eco = heats.some((p) => s.devices[p.id]?.mode === 'eco');
  const top = P.map((p) => ({ p, kw: devicePower(p, s.devices) })).filter((x) => x.kw >= 0.002).sort((a, b) => b.kw - a.kw).slice(0, 5);
  const dyr = now > 1.0;
  const delad = effektDelad(s);
  const helaMatt = delad.uppskattat === 0 && delad.uppmatt > 0;
  return (
    <div className="skarm lista-skarm hem4">
      <Header title="Energi" noBack status={helaMatt ? 'Uppmätt effekt just nu' : delad.uppmatt > 0 ? `${fmtKw(delad.uppmatt)} uppmätt · resten uppskattat` : 'Uppskattad effekt just nu'} />
      <Siffra v={totalPower(s)} unit="kW" label={`${helaMatt ? 'Uppmätt' : 'Uppskattat'} ${fmtKw(totalPower(s))} just nu`}
        sub={<>just nu<br /><span className={dyr ? 'varn-text' : ''}>{fmtNum(now, 2)} kr/kWh</span></>} />
      <EffektDelning s={s} />
      <PrisDiagram s={s} />
      <Forbrukning />
      <div className="sektion-rubrik">Agirs plan</div>
      <div className="linjer">
        <Rad namn="Billigast" status={`${c.when} ${c.label} · ${fmtNum(c.price, 2)} kr`} onOpen={() => {}} right={<span className="linje-pil-tom" />} />
        {charger && s.devices[charger.id] && (() => {
          const d = s.devices[charger.id];
          const smart = d.mode === 'smart';
          return <Rad namn="Laddbox" status={!d.on ? 'Ingen bil' : d.charging ? (smart ? 'Laddar nu · billigast just nu' : 'Laddar nu') : smart ? `Laddar ${c.when} ${c.label}` : 'Pausad'} onOpen={() => show(charger)}
            right={<Switch on={d.mode !== 'pause'} label={d.mode !== 'pause' ? 'Pausa laddningen' : 'Ladda när elen är billig'} onToggle={() => setDevice(charger.id, { mode: d.mode !== 'pause' ? 'pause' : 'smart' })} />} />;
        })()}
        {heats.length > 0 && <Rad namn="Golvvärme" status={eco ? (Object.keys(s.ecoSank).length ? 'Sänkt 1° nu · elen är dyr' : 'Sänker 1° när elen är dyr') : 'Samma värme hela dygnet'} onOpen={() => show(heats[0])}
          right={<Switch on={eco} label={eco ? 'Stäng av smart värme' : 'Låt golvvärmen följa elpriset'} onToggle={() => heats.forEach((p) => setDevice(p.id, { mode: eco ? 'comfort' : 'eco' }))} />} />}
      </div>
      <div className="sektion-rubrik">Drar mest nu</div>
      <div className="linjer">
        {top.length ? top.map(({ p, kw }) => <Rad key={p.id} namn={`${p.name} · ${roomName(p.room)}`} status={`${arUppmatt(p, s.devices) ? 'uppmätt' : 'ca'} ${kw < 1 ? `${Math.round(kw * 1000)} W` : fmtKw(kw)}`} onOpen={() => show(p)} />)
          : <Rad namn="Inget drar ström just nu" status="" onOpen={() => {}} right={<span className="linje-pil-tom" />} />}
      </div>
      <p className="fotnot">Uppmätt = enheten rapporterar själv sin effekt. Uppskattat = räknat från enhetens läge och typisk effekt. Elområde {REGIONS.find((r) => r.id === s.region)?.label}, ändra under Mer → Inställningar.</p>
      {el}
    </div>
  );
}

/* ---------------- Säkerhet ---------------- */

export function Sakerhet() {
  const s = useApp((x) => x);
  const { show, el } = useSheet();
  const P = allPlacements(s);
  const lock = P.find((p) => p.kind === 'lock');
  const rest = P.filter((p) => ['window', 'leak', 'camera', 'motion'].includes(p.kind));
  const order = { leak: 0, window: 1, camera: 2, motion: 3 } as Record<string, number>;
  rest.sort((a, b) => order[a.kind] - order[b.kind]);
  const warn = (p: Placement) => { const d = s.devices[p.id]; return !!d && ((p.kind === 'leak' && !!d.alert) || (p.kind === 'window' && !d.on)); };
  const dorr = lock ? lasVisning(lock.id, s) : null;
  const issues = rest.filter(warn).length + (dorr && dorr.lage !== 'last' ? 1 : 0);
  return (
    <div className="skarm lista-skarm hem4 at-sak">
      <Header title="Säkerhet" backTo="/" backLabel="Hem" status={issues ? `${issues} sak${issues > 1 ? 'er' : ''} att se över` : 'Allt är stängt och låst'} statusColor={issues ? 'var(--on)' : undefined} />
      <Yta className={'at-sak-hero' + (issues ? ' varn' : '') + (s.alarm !== 'off' ? ' larmat' : '')}>
        <span className="at-sak-skold" aria-hidden="true"><Icon name="shield" size={30} stroke={1.6} /></span>
        <span className="at-sak-text">
          <b>{s.alarm === 'full' ? 'Huset är larmat' : s.alarm === 'perimeter' ? 'Skalskyddet är på' : 'Larmet är av'}</b>
          {dorr && <Status lage={dorr.varn ? 'varn' : dorr.lage === 'last' ? 'bekraftad' : dorr.lage === 'laser' || dorr.lage === 'laserUpp' ? 'vantar' : 'av'}>{lock?.name}: {dorr.status}</Status>}
          <Status lage={issues ? 'varn' : 'bekraftad'}>{issues ? `${issues} sak${issues > 1 ? 'er' : ''} att se över` : 'Fönster stängda, inga läckor'}</Status>
        </span>
      </Yta>
      <div className="hem4-scener" role="group" aria-label="Larm">
        {ALARM_MODES.map((m) => (
          <button key={m.id} className={'scenknapp' + (s.alarm === m.id ? ' is-on' : '')} aria-pressed={s.alarm === m.id} onClick={() => setAlarm(m.id)}>{m.label}</button>
        ))}
      </div>
      {s.simulera && <p className="fotnot">När ni är borta tänds och släcks lampor i köket, sovrummet och entrén från solnedgången till 23:30, som om någon vore hemma.</p>}
      <div className="linjer topp-luft">
        {lock && dorr && <Rad namn={lock.name} status={dorr.lage === 'last' || dorr.lage === 'olast' ? deviceStatus(lock, s) : dorr.status} varn={dorr.varn} onOpen={() => show(lock)}
          right={<Switch on={dorr.last} label={dorr.etikett} onToggle={() => tryckLas(lock.id)} />} />}
        <Rad namn="Närvarosimulering" status={s.simulera ? (s.alarm === 'full' ? 'Aktiv i kväll' : 'Startar när ni larmar') : 'Av'} onOpen={() => setSimulera(!s.simulera)}
          right={<Switch on={s.simulera} label="Närvarosimulering" onToggle={() => setSimulera(!s.simulera)} />} />
        <Rad namn="Telefonen som kamera" status="Livebild till hushållet" onOpen={() => go('/kamera')} />
        <Rad namn="Kamerahändelser" status="Rörelse med bild" onOpen={() => go('/kamerahandelser')} />
        {rest.map((p) => <Rad key={p.id} namn={`${p.name} · ${roomName(p.room)}`} status={deviceStatus(p, s).replace('Tänder vid rörelse · ', '').replace('Bara avkänning · ', '')} varn={warn(p)} onOpen={() => show(p)} />)}
      </div>
      {el}
    </div>
  );
}
