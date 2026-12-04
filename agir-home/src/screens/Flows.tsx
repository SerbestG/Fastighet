import { Logo } from '../components/Logo';
import { useEffect, useRef, useState } from 'react';
import { AgirTip, Chip, Done, Header, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { GlowSlider } from '../components/GlowSlider';
import { FLOORS, HOME, isLightLike, ROOMS } from '../home/model';
import { ALL_PRODUCTS, CATALOG, type Product } from '../home/catalog';
import { addDevice, addAutomation, allPlacements, getState, patchApp, setDevice, setMany, setView, upsertSchedule } from '../state/store';
import { fmtTemp } from '../state/derived';
import { go } from '../router';
import { loadHAConfig } from '../devices';
import { getCloud } from '../cloud';

/* ---------------- Lägg till enhet ---------------- */

const GUESS: Partial<Record<string, string>> = { d1: 'kok', lk: 'bad', m1: 'entre', k1: 'entre', v1: 'sov', sp1: 'kok', sp2: 'kok', j1: 'kok' };
const gissaRum = (id: string) => { const g = GUESS[id]; return g && ROOMS.some((r) => r.id === g) ? g : ROOMS[0].id; };

export function LaggTill() {
  const [step, setStep] = useState(0);
  const [prod, setProd] = useState<Product>(ALL_PRODUCTS[0]);
  const [room, setRoom] = useState('kok');
  const [tip, setTip] = useState<'ja' | 'nej' | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const t = useRef<number>();
  useEffect(() => () => window.clearTimeout(t.current), []);

  const start = (pr: Product) => {
    setProd(pr); setRoom(gissaRum(pr.id)); setStep(1); setTip(null);
    window.scrollTo(0, 0);
    t.current = window.setTimeout(() => setStep(2), 700);
  };
  const finish = () => {
    const pl = addDevice(prod.kind, room, prod.defaultName, prod.name, prod.variant);
    setAdded(pl.id);
    setView({ floor: pl.floor });
    setStep(3);
  };
  const roomDef = ROOMS.find((r) => r.id === room)?.def ?? '';
  // Bara Home Assistant (miljövariabler): nya enheter läggs till där, inte i Agir.
  const haOnly = getState().source === 'Home Assistant';
  const haKopplad = !!loadHAConfig();
  const lightLike = isLightLike({ kind: prod.kind, variant: prod.variant });

  return (
    <div className="skarm lista-skarm">
      <Header title="Lägg till enhet" status={['Steg 1 av 4 · välj', 'Steg 2 av 4 · förbereder', 'Steg 3 av 4 · placera', 'Klart'][step]} />
      <div className="flode">
        {step === 0 && haOnly && (
          <div className="tip in" style={{ margin: 0 }}>
            <div className="tip-body">
              <span className="tip-label"><Icon name="home" size={15} stroke={1.8} />Enheterna kommer från Home Assistant</span>
              <span className="tip-text dim">Lägg till enheten i Home Assistant först. Den dyker sedan upp i Agir av sig själv.</span>
            </div>
          </div>
        )}
        {step === 0 && !haOnly && (
          <div className="in kolumn">
            <div className="tip in" style={{ margin: 0 }}>
              <div className="tip-body">
                <span className="tip-label"><Icon name="home" size={15} stroke={1.8} />{haKopplad ? 'Para en riktig enhet' : 'Riktiga enheter kopplas via Home Assistant'}</span>
                <span className="tip-text dim">{haKopplad
                  ? 'Skanna Matter-koden på kartongen så parar Home Assistant enheten, och du väljer rum. Zigbee- och wifi-enheter som redan finns i Home Assistant kopplar du på samma sida.'
                  : 'Anslut Home Assistant först, så kan du para Matter-enheter direkt härifrån. Här nedanför lägger du till en låtsasenhet i demohemmet för att prova.'}</span>
                <button className={haKopplad ? 'knapp-stor tryck' : 'textknapp'} style={{ alignSelf: haKopplad ? 'stretch' : 'flex-start' }} onClick={() => go(haKopplad ? '/anslut?para=1' : '/anslut')}>{haKopplad ? 'Para med Matter-kod' : 'Anslut Home Assistant'}</button>
              </div>
            </div>
            {CATALOG.map((g) => (
              <div key={g.id} className="kolumn tät">
                <span className="mini-label pad">{g.label.toUpperCase()}</span>
                <div className="sortiment">
                  {g.items.map((pr) => (
                    <button key={pr.id} className="produkt tryck" onClick={() => start(pr)}>
                      <span className="produkt-ikon" aria-hidden="true"><Icon name={pr.kind} size={17} stroke={1.8} /></span>
                      <span className="produkt-text">
                        <span className="produkt-namn">{pr.name}</span>
                        <span className="produkt-sub">{pr.sub}{pr.electrician ? ' · elektriker' : ''}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {step === 1 && (
          <div className="in kolumn centrerad">
            <svg className="snurr" width="120" height="120" viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="54" fill="none" stroke="#2C2D30" strokeWidth="4" />
              <circle cx="60" cy="60" r="54" fill="none" stroke="#D4B483" strokeWidth="4" strokeLinecap="round" strokeDasharray="110 400" />
            </svg>
            <span className="flode-titel">Förbereder {prod.name}</span>
            <span className="rad-sub">Demoenhet · styr inget riktigt</span>
            <div className="kort checklista" role="status">
              <span className="dim">{prod.sub}</span>
            </div>
          </div>
        )}
        {step === 2 && (
          <div className="in kolumn">
            <span className="flode-titel pad">Var sitter den?</span>
            <span className="rad-sub pad">Förslag: <b className="vit">{ROOMS.find((r) => r.id === gissaRum(prod.id))?.name}</b>, där den brukar sitta.</span>
            {FLOORS.map((f) => (
              <div key={f.id} className="kolumn tät">
                <span className="mini-label pad">{f.label.toUpperCase()}</span>
                <div className="rumval">
                  {ROOMS.filter((r) => r.floor === f.id).map((r) => (
                    <button key={r.id} className={'rumknapp tryck' + (room === r.id ? ' is-on' : '')} aria-pressed={room === r.id} onClick={() => setRoom(r.id)}>{r.name}</button>
                  ))}
                </div>
              </div>
            ))}
            <button className="knapp-stor tryck" onClick={finish}>Lägg till i {roomDef}</button>
          </div>
        )}
        {step === 3 && (
          <div className="in kolumn centrerad">
            <span className="bock"><Icon name="check" size={40} stroke={2.2} color="#2CC56F" /></span>
            <span className="flode-titel">{prod.defaultName} i {roomDef} är klar</span>
            <span className="rad-sub">Syns på ritningen som demoenhet. Koppla en riktig under Anslut.</span>
          </div>
        )}
      </div>
      {step === 3 && tip === null && (lightLike || prod.kind === 'leak' || prod.kind === 'motion') && (
        <AgirTip label="Agir föreslår"
          text={lightLike ? 'Ska den följa dygnsrytmen, så att ljuset blir varmare mot kvällen? Godnatt och Borta släcker den automatiskt.'
            : prod.kind === 'leak' ? 'Ska jag stänga huvudkranen automatiskt och larma alla vuxna om sensorn känner vatten?'
              : `Ska jag tända ${roomDef} när någon går in och det är mörkt, och släcka efter två minuter utan rörelse?`}
          yes="Ja, gör det" no="Inte nu" onYes={() => {
            if (added && lightLike) setDevice(added, { tone: 'auto' });
            if (added && prod.kind === 'motion') setDevice(added, { on: true, value: 2 });
            if (prod.kind === 'leak') addAutomation('Läcka upptäckt', 'Stäng vattnet och larma alla vuxna', 'leak', ['water-off']);
            setTip('ja');
          }} onNo={() => setTip('nej')} />
      )}
      {step === 3 && tip === 'ja' && <Done>{lightLike ? 'Klart. Den följer dygnet, och Godnatt och Borta släcker den.' : prod.kind === 'leak' ? 'Klart. Vattnet stängs automatiskt vid läcka.' : 'Klart. Rummet tänds vid rörelse när det är mörkt.'}</Done>}
      {step === 3 && (
        <div className="knapprad pad-sida">
          <button className="knapp-stor gra tryck" onClick={() => { setStep(0); setTip(null); }}>Lägg till fler</button>
          <button className="knapp-stor tryck" onClick={() => go('/', { replace: true })}>Visa på ritningen</button>
        </div>
      )}
    </div>
  );
}

/* ---------------- Välkommen ---------------- */

// Djurhudens planlösning: sovrum, kök & vardagsrum, badrum, entré och altan.
const TILES: [number, number, number, number, boolean][] = [[0, 23, 135, 224, false], [135, 23, 112, 224, true], [247, 23, 103, 107, false], [247, 130, 103, 117, true], [147, 247, 203, 110, false]];

export function Valkommen() {
  const [step, setStep] = useState(0);
  const [wake, setWake] = useState(getState().wake);
  const [namn, setNamn] = useState(getState().ownerName);
  const [temp, setTemp] = useState(getState().comfort);
  const [pref, setPref] = useState({ borta: true, natt: true, sol: true });
  const [inv, setInv] = useState({ sambo: false, barn: false, gast: false });
  const antal = Object.values(inv).filter(Boolean).length;
  const next = () => setStep((x) => Math.min(3, x + 1));

  const done = () => {
    const s = getState();
    // Med i ett hushåll redan: spara bara det personliga, rör inte hushållets värme, väckning och automationer.
    if (getCloud().household) {
      patchApp({ onboarded: true, wake, ownerName: namn.trim().split(/\s+/)[0] ?? '' });
      go(antal ? '/konto' : '/', { replace: true });
      return;
    }
    const heat = allPlacements(s).filter((p) => p.kind === 'heat' && s.devices[p.id]?.mode === 'comfort');
    setMany(Object.fromEntries(heat.map((h) => [h.id, { value: temp }])));
    // Väckningen är ett schema (sch-vakna): uppdatera det i stället för att lägga till en dubblett.
    const w = getState().schedules.find((x) => x.id === 'sch-vakna');
    const lamp = allPlacements(s).find((p) => p.room === 'sov' && isLightLike(p));
    if (w || pref.sol) upsertSchedule({ ...(w ?? { id: 'sch-vakna', name: 'Mjukt uppvaknande', targets: lamp ? [lamp.id] : [], value: 80, stop: 'time:08:00', days: [1, 2, 3, 4, 5], fade: 20 }), on: pref.sol, start: `time:${wake}` });
    patchApp({
      onboarded: true, wake, comfort: temp, ownerName: namn.trim().split(/\s+/)[0] ?? '',
      automations: getState().automations.map((a) => (a.id === 'a1' ? { ...a, on: pref.natt } : a.id === 'a2' ? { ...a, on: pref.borta } : a)),
    });
    // Valde man att bjuda in någon: till Konto, där inbjudan skickas som en länk.
    go(antal ? '/konto' : '/', { replace: true });
  };

  const prefs: [keyof typeof pref, string, string][] = [['borta', 'När du trycker Borta', 'Dörren låses också'], ['natt', 'Godnatt', 'Kl 23 släcks allt utom entrén'], ['sol', 'Mjuk väckning', 'Ljuset tonas upp 20 min innan']];
  const invs: [keyof typeof inv, string, string][] = [['sambo', 'Sambo eller partner', 'Full behörighet'], ['barn', 'Barn', 'Styr sitt eget rum'], ['gast', 'Gäst eller familj', 'Tidsbegränsad tillgång']];

  return (
    <div className="skarm valkommen">
      <div className="valk-topp">
        <Logo width={110} className="valk-logo" />
        <div className="steg" role="img" aria-label={`Steg ${step + 1} av 4`}>
          {[0, 1, 2, 3].map((i) => <span key={i} style={{ width: i === step ? 22 : 8, background: i <= step ? '#FFFFFF' : '#3A3B3F' }} />)}
        </div>
      </div>

      {step === 0 && (
        <div className="in valk-steg">
          <div className="valk-hus" aria-hidden="true">
            <div className="valk-skugga" />
            <div className="valk-plan">
              {TILES.map(([x, y, w, h, lit], i) => (
                <span key={i} style={{ left: x + 3, top: y + 3, width: w - 6, height: h - 6, animationDelay: `${i * 70}ms`,
                  background: lit ? 'radial-gradient(circle at 50% 45%, rgba(255,200,130,0.5), rgba(255,200,130,0.05) 75%), #2C2D30' : '#26272A' }} />
              ))}
            </div>
          </div>
          <span className="valk-kicker">{HOME.name} · {HOME.area}</span>
          <h1 className="valk-h1">Välkommen hem</h1>
          <span className="valk-ingress">Ditt hem är redan smart. {allPlacements(getState()).length} enheter i {ROOMS.length} rum är installerade och testade.</span>
          <label className="falt valk-namn">
            <span className="mini-label">VAD HETER DU?</span>
            <input className="agir-input" id="fornamn" value={namn} onChange={(e) => setNamn(e.target.value)} placeholder="Förnamn" autoComplete="given-name" enterKeyHint="next"
              onKeyDown={(e) => { if (e.key === 'Enter') next(); }} />
          </label>
          <div className="flex1" />
          <button className="knapp-stor tryck" onClick={next}>Kom igång</button>
          <span className="valk-fot">Tar under en minut</span>
        </div>
      )}

      {step === 1 && (
        <div className="in valk-steg gap">
          <h1 className="valk-h2">Hur vill du ha det?</h1>
          <span className="rad-sub stor">Agir börjar med det här och lär sig sedan av er vardag.</span>
          <span className="mini-label">DU VAKNAR OFTAST</span>
          <div className="vakna">{['06:00', '06:30', '07:00', '08:00'].map((t) => <Chip key={t} on={wake === t} onClick={() => setWake(t)}>{t}</Chip>)}</div>
          <div className="komfort-rad"><span className="mini-label">KOMFORT</span><span className="komfort-varde">{fmtTemp(temp)}</span></div>
          <GlowSlider value={temp} min={19} max={24} step={0.5} look="heat" icon="heat" label="Komforttemperatur" valueText={`${temp} grader`} onChange={setTemp} />
          <div className="kort rader-kort">
            {prefs.map(([k, label, sub]) => (
              <div key={k} className="rad inre"><span className="rad-text"><span className="rad-titel">{label}</span><span className="rad-sub">{sub}</span></span>
                <Switch on={pref[k]} label={label} onToggle={() => setPref({ ...pref, [k]: !pref[k] })} /></div>
            ))}
          </div>
          <div className="flex1" />
          <button className="knapp-stor tryck" onClick={next}>Fortsätt</button>
        </div>
      )}

      {step === 2 && (
        <div className="in valk-steg gap">
          <h1 className="valk-h2">Bor du med någon?</h1>
          <span className="rad-sub stor">De får en egen inloggning. Du skickar en länk från Konto i nästa steg.</span>
          {invs.map(([k, name, sub]) => (
            <button key={k} className={'bjudin tryck' + (inv[k] ? ' is-on' : '')} aria-pressed={inv[k]} onClick={() => setInv({ ...inv, [k]: !inv[k] })}>
              <span className="rad-text"><span className="rad-titel">{name}</span><span className="rad-sub">{sub}</span></span>
              <span className="bjudin-mark">{inv[k] ? '✓ Bjuds in' : 'Lägg till'}</span>
            </button>
          ))}
          <div className="flex1" />
          <button className="knapp-stor tryck" onClick={next}>{antal ? 'Fortsätt' : 'Hoppa över'}</button>
        </div>
      )}

      {step === 3 && (
        <div className="in valk-steg slut">
          <h1 className="valk-h1">Hemmet är ditt.</h1>
          <div className="kort sammanfattning">
            <span className="tip-label"><Icon name="spark" size={15} stroke={1.8} />Agir har ställt in</span>
            <span className="sammanfattning-text">
              Väckning {wake}{pref.sol ? ' med mjukt ljus' : ''}<br />
              Komfort {fmtTemp(temp)} i alla rum<br />
              {pref.borta ? 'Borta låser dörren' : 'Borta-läge manuellt'}{pref.natt ? ' · Godnatt kl 23' : ''}<br />
              Smart laddning och Eko-värme följer elpriset{antal ? <><br />Sedan: skicka inbjudan från Konto</> : null}
            </span>
          </div>
          <button className="knapp-stor tryck" onClick={done}>Öppna mitt hem</button>
        </div>
      )}
    </div>
  );
}
