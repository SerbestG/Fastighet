import { useState } from 'react';
import { go } from '../router';
import { AgirTip, Chip, Done, Header, Link, Row, SectionLabel, Switch } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { toast } from '../components/toast';
import { NewScenePill } from '../components/SceneSaver';
import {
  addAutomation, allPlacements, claimRunner, getState, PHONE_ID, deleteScene, dismiss, runAutomation, setView, markEventDone, patchApp, resetDemo, setPlace, setRegion, exportHome, importHome, sunTime, notify, toggleAutomation, togglePerm,
  useApp, type EventCat, type PermKey,
} from '../state/store';
import { clock, fmtTemp } from '../state/derived';
import { REGIONS, type Region } from '../live';
import { TEMAN } from '../theme';
import { useCloud } from '../cloud';
import { askNotify, notifyPermission } from '../notify';
import { HOME, ROOMS } from '../home/model';
import { loadHAConfig } from '../devices';

/* ---------------- Automationer ---------------- */

/** Nästa tidsstyrda automation idag, t.ex. "Godnatt 23:00". */
function nasta(s: ReturnType<typeof getState>) {
  const now = new Date(), hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const tider = s.automations.filter((a) => a.on).map((a) => {
    const w = a.when ?? ({ a1: 'time:23:00', a5: 'sun' } as Record<string, string>)[a.id];
    const t = w?.startsWith('time:') ? w.slice(5) : w === 'sun' ? sunTime('sunset') : null;
    return t ? { namn: a.name, t } : null;
  }).filter((x): x is { namn: string; t: string } => !!x).sort((a, b) => ((a.t > hm ? '' : '~') + a.t).localeCompare((b.t > hm ? '' : '~') + b.t));
  return tider[0] ? `${tider[0].namn} ${tider[0].t}` : '';
}

const WHEN = { hem: 'Jag kommer hem', klocka: 'Kl 07:00', dorr: 'Dörren låses upp', sol: 'Solnedgång', pris: 'Billig el' } as const;
const WHEN_RULE: Record<keyof typeof WHEN, string> = { hem: 'home', klocka: 'time:07:00', dorr: 'door', sol: 'sun', pris: 'cheap' };
const DO = { hall: 'Tänd i entrén', varme: 'Höj värmen', pers: 'Persienner ner', musik: 'Spela musik', las: 'Lås dörren' } as const;

export function Automationer() {
  const s = useApp((x) => x);
  const [when, setWhen] = useState<keyof typeof WHEN>('hem');
  const [dos, setDos] = useState<(keyof typeof DO)[]>(['hall', 'varme']);
  const cloud = useCloud();
  const aktiva = s.automations.filter((a) => a.on).length;
  const kan = dos.length > 0;
  return (
    <div className="skarm lista-skarm">
      <Header title="Automationer" status={`${aktiva} aktiva${nasta(s) ? ` · nästa: ${nasta(s)}` : ''}`} />
      <div className="mellan" />
      <p className="fotnot">{cloud.household
        ? s.runner === PHONE_ID ? 'Den här telefonen kör hushållets automationer och scheman medan Agir Home är öppen.'
          : <>Automationerna körs av {s.runnerName || 'en annan telefon'} medan appen är öppen där. <button className="textknapp" onClick={() => { claimRunner(); toast('Den här telefonen kör nu automationerna.'); }}>Kör här i stället</button></>
        : 'Automationerna körs i den här telefonen medan Agir Home är öppen. Med Agir Hub körs de dygnet runt.'}</p>

      <div className="kort ny-auto">
        <span className="ny-auto-titel">Ny automation</span>
        <span className="mini-label">NÄR</span>
        <div className="chips">{(Object.keys(WHEN) as (keyof typeof WHEN)[]).map((k) => <Chip key={k} on={when === k} onClick={() => setWhen(k)}>{WHEN[k]}</Chip>)}</div>
        <span className="mini-label">GÖR</span>
        <div className="chips">{(Object.keys(DO) as (keyof typeof DO)[]).map((k) => <Chip key={k} on={dos.includes(k)} onClick={() => setDos(dos.includes(k) ? dos.filter((x) => x !== k) : [...dos, k])}>{DO[k]}</Chip>)}</div>
        <button className={'knapp-stor tryck' + (kan ? '' : ' av')} disabled={!kan}
          onClick={() => { addAutomation(WHEN[when], dos.map((d) => DO[d]).join(', '), WHEN_RULE[when], dos); setDos([]); toast('Automationen är sparad och aktiv.'); }}>
          {kan ? 'Spara automation' : 'Välj minst en åtgärd'}
        </button>
      </div>

      {(
        <>
          <SectionLabel>Egna scener</SectionLabel>
          <div className="ny-scen-rad"><span className="rad-sub">Ställ in ljuset som du vill ha det och spara det som en scen. Den hamnar på Hem.</span><NewScenePill /></div>
          <div className="rader">
            {s.customScenes.map((sc) => (
              <Row key={sc.id} label={sc.label} sub={`${Object.keys(sc.patches).length} enheter · syns på Hem`}
                right={<button className="chip tryck" onClick={() => { deleteScene(sc.id); toast(`${sc.label} är borttagen.`); }}>Ta bort</button>} />
            ))}
          </div>
        </>
      )}

      <SectionLabel>Dina automationer</SectionLabel>
      <div className="rader">
        {s.automations.map((a) => (
          <Row key={a.id} label={a.name} sub={a.lastRun ? `${a.sub} · körde ${clock(a.lastRun)}` : a.sub}
            right={<div className="rad-knappar">
              {a.on && <button className="chip liten tryck" onClick={() => { runAutomation(a, 'Kördes för hand.'); toast(`${a.name} körs nu.`); }}>Kör nu</button>}
              <Switch on={a.on} label={a.name} onToggle={() => toggleAutomation(a.id)} />
            </div>} />
        ))}
      </div>
    </div>
  );
}

/* ---------------- Hushållet ---------------- */

const RIGHTS: [PermKey, string, string, string][] = [
  ['ljus', 'Ljus', 'Alla rum', 'Bara sitt eget rum'], ['varme', 'Golvvärme', 'Alla zoner', '±1° i sitt rum'],
  ['las', 'Låsa upp ytterdörren', 'Med telefon, klocka eller kod', 'Kan bara låsa'], ['larm', 'Larm', 'Slå på och av', 'Ingen åtkomst'],
  ['kamera', 'Kameror', 'Live och historik', 'Ingen åtkomst'], ['ladd', 'Laddbox', 'Starta och schemalägga', 'Ingen åtkomst'],
];

export function Hushallet() {
  const s = useApp((x) => x);
  const [selRaw, setSel] = useState(() => s.members[0]?.id ?? 'du');
  const sel = s.members.some((x) => x.id === selRaw) ? selRaw : s.members[0]?.id ?? 'du';
  const extended = s.dismissed.includes('tip-mormor-ja');
  const tipOpen = !s.dismissed.includes('tip-mormor');
  const m = s.members.find((x) => x.id === sel) ?? s.members[0];
  const owner = sel === 'du';
  const p = s.perms[sel] ?? { ljus: true, varme: true, las: true, larm: true, kamera: true, ladd: true };
  return (
    <div className="skarm lista-skarm">
      <Header title="Hushållet" status={`${s.members.length} ${s.members.length === 1 ? 'person' : 'personer'} · ${HOME.name}`} />
      <div className="medlemmar">
        {s.members.map((x) => (
          <button key={x.id} className="medlem tryck" aria-pressed={sel === x.id} onClick={() => setSel(x.id)}>
            <span className="medlem-ava" style={{ background: x.color, boxShadow: sel === x.id ? '0 0 0 3px #18191B, 0 0 0 5px #FFFFFF' : 'none' }}>{x.initial}</span>
            <span className="medlem-namn">{x.name}</span>
            <span className="medlem-roll">{x.id === 'gast' && extended ? 't.o.m. nästa sön' : x.role}</span>
          </button>
        ))}
        <button className="medlem tryck bjud" onClick={() => go('/konto')}>
          <span className="medlem-ava plus"><Icon name="plus" size={22} stroke={2} /></span>
          <span className="medlem-namn">Bjud in</span>
        </button>
      </div>
      {tipOpen && (
        <AgirTip label="Agir · gästtillgång" text="Mormors tillgång tar slut på söndag, men hon har låst upp dörren varje dag den här veckan. Ska jag förlänga en vecka?"
          yes="Förläng" no="Låt den gå ut" onYes={() => { dismiss('tip-mormor'); dismiss('tip-mormor-ja'); }} onNo={() => dismiss('tip-mormor')} />
      )}
      {extended && <Done>Mormor har tillgång en vecka till. Hon får en notis.</Done>}
      <div className="vald">
        <span className="vald-namn">{m.name}</span>
        <span className="rad-sub">{m.id === 'gast' && extended ? 'Gäst · tillgång till och med nästa söndag' : m.desc}</span>
      </div>
      <SectionLabel>Får styra</SectionLabel>
      <div className="rader">
        {RIGHTS.map(([k, label, yes, no]) => (
          <Row key={k} label={label} sub={p[k] ? yes : no} right={<Switch on={p[k]} label={label} locked={owner} onToggle={() => togglePerm(sel, k)} />} />
        ))}
      </div>
    </div>
  );
}

/* ---------------- Inställningar ---------------- */

function NotisRad() {
  const [perm, setPerm] = useState(notifyPermission());
  const sub = perm === 'granted' ? 'På · även när appen ligger i bakgrunden' : perm === 'denied' ? 'Nekat · slå på under telefonens inställningar för Agir Home'
    : perm === 'unsupported' ? 'Lägg till Agir Home på hemskärmen först (Dela → Lägg till på hemskärmen)' : 'Läcka, olåst dörr och larm direkt i telefonen';
  return (
    <Row label="Notiser i telefonen" sub={sub} right={perm === 'granted'
      ? <button className="chip tryck" onClick={() => void notify('agir', 'Agir Home', 'Notiserna fungerar. Så här ser en varning ut.', '/', true).then((ok) => { if (!ok) toast('Notisen kunde inte visas.'); })}>Testa</button>
      : perm === 'default' ? <button className="chip tryck" onClick={() => void askNotify().then(setPerm)}>Slå på</button> : null} />
  );
}

async function sparaFil() {
  const name = `agir-${HOME.short.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([exportHome()], name, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Agir Home' }); return; }
  } catch { /* avbrutet */ return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Filen är sparad.');
}
async function lasFil(f: File) {
  try { importHome(await f.text()); toast('Inställningarna är inlästa.'); }
  catch (e) { toast(e instanceof Error && e.message.startsWith('Det här') ? e.message : 'Filen gick inte att läsa.'); }
}

function OrtRad() {
  const place = useApp((x) => x.place);
  const outdoor = useApp((x) => x.outdoor);
  const [v, setV] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const spara = async () => {
    if (!v.trim()) return;
    setMsg('Söker …');
    try { const n = await setPlace(v.trim()); setMsg(n ? null : 'Hittade ingen ort med det namnet'); if (n) { setV(''); toast(`Vädret hämtas nu för ${n}.`); } }
    catch { setMsg('Kunde inte söka just nu'); }
  };
  return (
    <Row label="Ort" sub={msg ?? (place ? `${place.name}${outdoor !== null ? ` · ${fmtTemp(outdoor)} ute` : ''}` : 'För riktig utetemperatur')} right={
      <form onSubmit={(e) => { e.preventDefault(); void spara(); }}>
        <input className="agir-input namnfalt" id="ort" aria-label="Ort" value={v} placeholder={place ? 'Byt ort' : 'T.ex. Hudiksvall'} enterKeyHint="search"
          onChange={(e) => setV(e.target.value.slice(0, 40))} onBlur={() => void spara()} />
      </form>} />
  );
}

export function Installningar() {
  const s = useApp((x) => x);
  const cloud = useCloud();
  const n = allPlacements(s).length;
  const ha = loadHAConfig();
  const [sure, setSure] = useState(false);
  const menu: [string, IconName, string, string][] = [
    ['/konto', 'people', 'Konto och hushåll', cloud.household ? `${cloud.household.name} · ${cloud.members.length} ${cloud.members.length === 1 ? 'medlem' : 'medlemmar'}` : cloud.user ? 'Inloggad · skapa eller gå med i hushållet' : 'Logga in och dela hemmet med familjen'],
    ['/hushallet', 'shield', 'Behörigheter', `${s.members.length} ${s.members.length === 1 ? 'person' : 'personer'}`],
    ['/enheter', 'grid', 'Enheter och rum', `${n} enheter · ${ROOMS.length} rum · batteri och signal`],
    ['/automationer', 'clock', 'Automationer', `${s.automations.filter((a) => a.on).length} aktiva`],
    ['/anslut', 'home', 'Home Assistant', ha ? `Ansluten · ${Object.keys(ha.map).length} riktiga enheter` : 'Koppla in riktiga enheter'],
    ['/sortiment', 'spark', 'Agir-sortimentet', 'Dimrar, reläer, LED, sensorer · boka elektriker'],
    ['/enheter', 'hub', 'Agir Hub', `${s.source || 'Demo-läge'} · fungerar även utan internet`],
    ['/integritet', 'shield', 'Integritet', 'Vad som sparas, var och hur länge'],
  ];
  const notes: [string, string, string, boolean?][] = [
    ['lacka', 'Vattenläcka', 'Alltid på', true], ['las', 'Dörren lämnas olåst', 'Efter 10 minuter'], ['larm', 'Larmet går', 'Till alla vuxna'],
    ['agir', 'Förslag från Agir', 'Högst ett om dagen'], ['pris', 'Elpriset är högt', 'Tips om vad som kan vänta'],
  ];
  return (
    <div className="skarm lista-skarm">
      <Header title="Inställningar" status={`${HOME.name} · ${n} enheter · ${s.online ? 'allt online' : 'offline'}`} />
      <div className="mellan" />
      <nav className="meny-lista">
        {menu.map(([to, icon, label, sub]) => (
          <Link key={label} to={to} className="meny-rad tryck">
            <Icon name={icon} size={24} stroke={1.7} color="#C9CACD" />
            <span className="meny-rad-text"><span className="meny-rad-titel">{label}</span><span className="rad-sub">{sub}</span></span>
            <Icon name="chevron" size={20} stroke={2} color="#6C6E72" />
          </Link>
        ))}
      </nav>
      <SectionLabel>Utseende</SectionLabel>
      <div className="temaval" role="radiogroup" aria-label="Tema">
        {TEMAN.map((t) => (
          <button key={t.id} role="radio" aria-checked={s.tema === t.id} className={'temaknapp' + (s.tema === t.id ? ' is-on' : '')} onClick={() => patchApp({ tema: t.id })}>
            <span className="temaprov" style={{ background: t.bg }}><i style={{ background: t.dot }} /></span>{t.label}
          </button>
        ))}
      </div>
      <p className="fotnot">{s.tema === 'auto' ? `Auto: ljus Sand på dagen, mörk Sand från solnedgången (${sunTime('sunset')}, tidigast 17:00).` : 'Temat gäller hela tiden.'}</p>
      <SectionLabel>Visning</SectionLabel>
      <div className="rader">
        <Row label="Ditt namn" sub="Står i hälsningen på Hem" right={
          <input className="agir-input namnfalt" id="namn" aria-label="Ditt namn" value={s.ownerName} placeholder="Förnamn" autoComplete="given-name"
            onChange={(e) => patchApp({ ownerName: e.target.value.slice(0, 24) })} />} />
        <Row label="Elområde" sub="För riktiga spotpriser" right={
          <select className="agir-input namnfalt" aria-label="Elområde" value={s.region} onChange={(e) => setRegion(e.target.value as Region)}>
            {REGIONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>} />
        <OrtRad />
        <Row label="Visa huset ovanifrån" sub="Platt 2D-ritning i stället för 3D" right={<Switch on={s.view.mode === '2d'} label="Visa huset ovanifrån" onToggle={() => setView({ mode: s.view.mode === '2d' ? '3d' : '2d' })} />} />
      </div>

      <SectionLabel>Aviseringar</SectionLabel>
      <div className="rader">
        <NotisRad />
        {notes.map(([k, label, sub, lock]) => (
          <Row key={k} label={label} sub={sub} right={<Switch on={!!s.notify[k]} locked={lock} label={label} onToggle={() => patchApp({ notify: { ...s.notify, [k]: !s.notify[k] } })} />} />
        ))}
      </div>
      <SectionLabel>Säkerhetskopia</SectionLabel>
      <div className="rader">
        <Row label="Spara hemmets inställningar" sub="Scener, scheman, knappar och egna foton i en fil" right={<button className="chip tryck" onClick={() => void sparaFil()}>Spara</button>} />
        <Row label="Läs in från fil" sub="T.ex. till en ny telefon eller någon i hushållet" right={
          <label className="chip tryck">Välj fil<input type="file" accept="application/json,.json,.agir" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void lasFil(f); }} /></label>} />
      </div>
      <SectionLabel>Demo</SectionLabel>
      <div className="rader">
        <Row label="Börja om demot" sub="Återställer enheter, scener och välkomstguiden" right={<button className="chip tryck" onClick={() => { if (sure) resetDemo(); else { setSure(true); setTimeout(() => setSure(false), 4000); } }}>{sure ? 'Tryck igen' : 'Återställ'}</button>} />
      </div>
    </div>
  );
}

/* ---------------- Händelser ---------------- */

const dayLabel = (t: number) => {
  const d = new Date(t), now = new Date();
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
  return days === 0 ? 'Idag' : days === 1 ? 'Igår' : d.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' });
};

const CAT_COLOR: Record<EventCat, string> = { sak: '#F0A030', klim: '#FF9B57', agir: '#E6CFA6', energi: '#2CC56F' };
const FILTERS: [EventCat | 'allt', string][] = [['allt', 'Allt'], ['sak', 'Säkerhet'], ['klim', 'Klimat'], ['energi', 'Energi'], ['agir', 'Agir']];

export function Handelser() {
  const s = useApp((x) => x);
  const [f, setF] = useState<EventCat | 'allt'>('allt');
  const today = s.events.filter((e) => new Date(e.at).toDateString() === new Date().toDateString());
  const list = [...s.events].sort((a, b) => b.at - a.at).filter((e) => f === 'allt' || e.cat === f);
  return (
    <div className="skarm lista-skarm">
      <Header title="Händelser" status={`Idag · ${today.length} händelser · Agir skötte ${today.filter((e) => e.byAgir).length} själv`} />
      <div role="group" aria-label="Filtrera" className="chips filter">
        {FILTERS.map(([id, label]) => <Chip key={id} on={f === id} onClick={() => setF(id)}>{label}</Chip>)}
      </div>
      <div className="logg">
        {list.map((e, i) => (
          <div key={e.id}>
          {(i === 0 || dayLabel(list[i - 1].at) !== dayLabel(e.at)) && <span className="sektion dag">{dayLabel(e.at)}</span>}
          <div className="logg-rad">
            <span className="logg-tid">{clock(e.at)}</span>
            <div className="logg-text">
              <span className="logg-titel"><span className="prick" style={{ background: CAT_COLOR[e.cat] }} />{e.title}</span>
              <span className="rad-sub">{e.byAgir ? `${e.sub.replace(/\.$/, '')} · av Agir` : e.sub}</span>
              {e.action && (
                <button className={'handling tryck' + (e.done ? ' klar-knapp' : '')} disabled={e.done}
                  onClick={() => { markEventDone(e.id); toast(e.action!.done + '.'); }}>
                  {e.done ? `${e.action.done} ✓` : e.action.label}
                </button>
              )}
            </div>
          </div>
          </div>
        ))}
        {list.length === 0 && <span className="tom">Inga händelser här än.</span>}
      </div>
    </div>
  );
}
