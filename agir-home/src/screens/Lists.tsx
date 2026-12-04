import { useState } from 'react';
import { go } from '../router';
import { AgirTip, Chip, Header, Link, Row, SectionLabel, Switch } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { toast } from '../components/toast';
import { NewScenePill } from '../components/SceneSaver';
import {
  addAutomation, allPlacements, claimRunner, dismiss, fullBehorighet, getState, hubLever, PHONE_ID, deleteScene, runAutomation, setView, markEventDone, patchApp, resetDemo, setPlace, setRegion, exportHome, importHome, sunTime, notify, toggleAutomation,
  useApp, type EventCat, type PermKey,
} from '../state/store';
import { clock, fmtTemp } from '../state/derived';
import { REGIONS, type Region } from '../live';
import { TEMAN } from '../theme';
import { setMember, skapaDorrkod, tabortDorrkod, useCloud } from '../cloud';
import { delarPlats, sattHemHar, slaPaPlatsdelning } from '../cloud/narvaro';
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
      <Header title="Automationer" backTo="/automation" backLabel="Automation" status={`${aktiva} aktiva${nasta(s) ? ` · nästa: ${nasta(s)}` : ''}`} />
      <div className="mellan" />
      <p className="fotnot">{cloud.household
        ? hubLever(s) ? `Agir Hub kör hushållets automationer och scheman dygnet runt, även när appen är stängd.`
        : s.runner === PHONE_ID ? 'Den här telefonen kör hushållets automationer och scheman medan Agir Home är öppen.'
          : <>Automationerna körs av {s.runnerName || 'en annan telefon'} medan appen är öppen där. <button className="textknapp" onClick={() => { claimRunner(); toast('Den här telefonen kör nu automationerna.'); }}>Kör här i stället</button></>
        : 'Automationerna körs i den här telefonen medan Agir Home är öppen. Med Agir Hub körs de dygnet runt.'}</p>

      {s.vaneForslag.filter((f) => !s.dismissed.includes(f.key)).slice(0, 2).map((f) => (
        <AgirTip key={f.key} label="Agir har sett en vana" text={f.text} yes="Gör det automatiskt" no="Inte nu"
          onYes={() => {
            if (!fullBehorighet()) { toast('Bara vuxna i hushållet kan skapa automationer.'); return; }
            const p = allPlacements(s).find((x) => x.id === f.device_id);
            const nar = f.dagar.length === 7 ? 'varje dag' : f.dagar.length === 5 ? 'vardagar' : 'helger';
            addAutomation(`${p?.name ?? 'Enhet'} ${f.on ? 'tänds' : 'släcks'} ${f.tid}`, `${nar} · Agir såg vanan`, `time:${f.tid}`, [f.on ? `on:${f.device_id}` : `plug-off:${f.device_id}`], f.dagar);
            dismiss(f.key);
            toast('Klart. Agir sköter det från och med nu.');
          }}
          onNo={() => dismiss(f.key)} />
      ))}

      <div className="kort ny-auto">
        <span className="ny-auto-titel">Ny automation</span>
        <span className="mini-label">NÄR</span>
        <div className="chips">{(Object.keys(WHEN) as (keyof typeof WHEN)[]).map((k) => <Chip key={k} on={when === k} onClick={() => setWhen(k)}>{WHEN[k]}</Chip>)}</div>
        <span className="mini-label">GÖR</span>
        <div className="chips">{(Object.keys(DO) as (keyof typeof DO)[]).map((k) => <Chip key={k} on={dos.includes(k)} onClick={() => setDos(dos.includes(k) ? dos.filter((x) => x !== k) : [...dos, k])}>{DO[k]}</Chip>)}</div>
        <button className={'knapp-stor tryck' + (kan ? '' : ' av')} disabled={!kan}
          onClick={() => { if (!fullBehorighet()) { toast('Bara vuxna i hushållet kan skapa automationer.'); return; } addAutomation(WHEN[when], dos.map((d) => DO[d]).join(', '), WHEN_RULE[when], dos); setDos([]); toast('Automationen är sparad och aktiv.'); }}>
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
              {a.on && <button className="chip liten tryck" onClick={() => { if (!fullBehorighet()) { toast('Bara vuxna i hushållet kan köra automationer för hand.'); return; } runAutomation(a, 'Kördes för hand.'); toast(`${a.name} körs nu.`); }}>Kör nu</button>}
              <Switch on={a.on} label={a.name} onToggle={() => toggleAutomation(a.id)} />
            </div>} />
        ))}
      </div>
    </div>
  );
}

/* ---------------- Hushållet ---------------- */

const RIGHTS: [PermKey, string, string, string][] = [
  ['ljus', 'Ljus', 'Tända, släcka och dimra', 'Ingen åtkomst'], ['varme', 'Golvvärme', 'Ändra temperatur och läge', 'Ingen åtkomst'],
  ['las', 'Låsa upp ytterdörren', 'Från appen', 'Kan bara låsa'], ['larm', 'Larm', 'Slå på och av', 'Ingen åtkomst'],
  ['kamera', 'Kameror', 'Livebild, händelser och klipp', 'Ingen åtkomst'], ['ladd', 'Laddbox', 'Starta, pausa och laddgräns', 'Ingen åtkomst'],
];
const ROLLER: [string, string, string][] = [['vuxen', 'Vuxen', 'Allt utom att ändra andras behörigheter'], ['barn', 'Barn', 'Ljus och värme, inte lås, larm eller kameror'], ['gast', 'Gäst', 'Bara ljuset'], ['agare', 'Ägare', 'Allt, och kan bjuda in och ändra behörigheter']];
const MALL: Record<string, Partial<Record<PermKey, boolean>>> = {
  vuxen: { ljus: true, varme: true, las: true, larm: true, kamera: true, ladd: true },
  barn: { ljus: true, varme: true, las: false, larm: false, kamera: false, ladd: false },
  gast: { ljus: true, varme: false, las: false, larm: false, kamera: false, ladd: false },
  agare: { ljus: true, varme: true, las: true, larm: true, kamera: true, ladd: true },
};
const FARG = ['#D6C7AC', '#A9C4B8', '#C9A9A6', '#A6B4C9', '#C9C2A6'];

/** Vem är hemma, och hemma/borta automatiskt. Telefonen skickar bara "hemma" eller "borta", aldrig sin position. */
function HemmaNu({ agare }: { agare: boolean }) {
  const s = useApp((x) => x);
  const [dela, setDela] = useState(delarPlats());
  const [busy, setBusy] = useState(false);
  const fel = (e: unknown) => toast(e instanceof Error ? e.message : 'Det gick inte.');
  return (
    <>
      <SectionLabel>Hemma just nu</SectionLabel>
      <div className="rader">
        {s.narvaro.length ? s.narvaro.map((n) => (
          <Row key={n.user_id} label={n.namn} sub={`${n.hemma ? 'Hemma' : 'Borta'} · ${clock(n.at)}`} right={<span className={'narvaro-prick' + (n.hemma ? ' hemma' : '')} aria-hidden="true" />} />
        )) : <Row label="Ingen delar sin närvaro än" sub="Slå på nedan i varje telefon." />}
        <Row label="Dela om jag är hemma" sub={s.hem ? 'Bara hemma eller borta skickas – aldrig var du är. Uppdateras när appen är öppen.' : 'Hemmets läge behöver sättas först.'}
          right={<Switch on={dela} label="Dela om jag är hemma" onToggle={() => { if (!s.hem) { toast('Sätt hemmets läge först.'); return; } const n = !dela; setDela(n); void slaPaPlatsdelning(n).catch((e) => { setDela(!n); fel(e); }); }} />} />
        <Row label="Hemma/borta automatiskt" sub={s.autoNarvaro ? 'När sista går: släck, lås och larma. När någon kommer hem: avlarma och tänd.' : 'Av'}
          right={<Switch on={s.autoNarvaro} label="Hemma/borta automatiskt" locked={!fullBehorighet()} onToggle={() => patchApp({ autoNarvaro: !s.autoNarvaro })} />} />
        {agare && (
          <Row label="Hemmets läge" sub={s.hem ? 'Satt. Stå hemma och tryck för att flytta det hit.' : 'Stå hemma och tryck, så vet Agir var hemmet är.'}
            right={<button className="chip tryck" disabled={busy} onClick={() => { setBusy(true); void sattHemHar().then(() => toast('Hemmets läge är sparat.'), fel).finally(() => setBusy(false)); }}>{busy ? 'Hämtar …' : s.hem ? 'Flytta hit' : 'Sätt här'}</button>} />
        )}
      </div>
    </>
  );
}

/** Koder till ytterdörren för en medlem. Ägaren skapar och tar bort, medlemmen ser sin egen. */
function Dorrkoder({ userId, namn, giltigTill, agare }: { userId: string; namn: string; giltigTill: string | null; agare: boolean }) {
  const c = useCloud();
  const hub = useApp((x) => hubLever(x));
  const [busy, setBusy] = useState(false);
  const mina = c.koder.filter((k) => k.user_id === userId);
  const datum = (t: string) => new Date(t).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' });
  const dela = async (kod: string, till: string | null) => {
    const text = `Din kod till ytterdörren på ${c.household?.name ?? 'hemmet'}: ${kod}${till ? `. Gäller till och med ${datum(till)}` : ''}.`;
    if (navigator.share) { try { await navigator.share({ text }); } catch { /* avbrutet */ } return; }
    await navigator.clipboard.writeText(text); toast('Koden är kopierad.');
  };
  if (!agare && !mina.length) return null;
  return (
    <>
      <SectionLabel>Kod till ytterdörren</SectionLabel>
      <div className="rader">
        {mina.map((k) => (
          <Row key={k.id} label={k.code.split('').join(' ')}
            sub={`${k.status === 'aktiv' ? 'Aktiv i låset' : k.status === 'fel' ? k.status_info || 'Låset tog inte emot koden' : hub ? 'Läggs in i låset av Agir Hub …' : 'Läggs in när Agir Hub är igång'}${k.valid_until ? ` · t.o.m. ${datum(k.valid_until)}` : ''}`}
            subWarn={k.status === 'fel'}
            right={<div className="rad-knappar">
              <button className="chip liten tryck" onClick={() => void dela(k.code, k.valid_until)}>Dela</button>
              {agare && <button className="chip liten tryck" onClick={() => void tabortDorrkod(k.id).then(() => toast('Koden tas bort ur låset.'), (e) => toast(e.message))}>Ta bort</button>}
            </div>} />
        ))}
      </div>
      {agare && !mina.length && (
        <div style={{ padding: '4px 16px 0' }}>
          <button className="knapp-linje bred" disabled={busy} onClick={() => { setBusy(true); void skapaDorrkod(namn, userId, giltigTill).then(() => toast('Koden är skapad.'), (e) => toast(e.message)).finally(() => setBusy(false)); }}>
            {busy ? 'Skapar …' : `Skapa en kod till ${namn}`}
          </button>
          <p className="fotnot" style={{ margin: '6px 0 0' }}>{giltigTill ? `Koden slutar gälla samtidigt som tillgången (${datum(giltigTill)}).` : 'Koden gäller tills du tar bort den.'} Agir Hub lägger in den i låset. Fungerar med Z-Wave-lås i Home Assistant.</p>
        </div>
      )}
    </>
  );
}

export function Hushallet() {
  const c = useCloud();
  const [selRaw, setSel] = useState<string | null>(null);
  const [fel, setFel] = useState<string | null>(null);
  if (!c.household) {
    return (
      <div className="skarm lista-skarm hem4">
        <Header title="Behörigheter" backTo="/installningar" backLabel="Inställningar" status="Vem får styra vad" />
        <div className="konto-block">
          <p className="konto-text">Behörigheter gäller för medlemmar i ett delat hushåll. Logga in och skapa hushållet, så kan du bjuda in familjen och bestämma vad var och en får styra.</p>
          <button className="knapp-fylld" onClick={() => go('/konto')}>Till Konto</button>
        </div>
      </div>
    );
  }
  const jag = c.user?.id;
  const agare = c.household.role === 'agare';
  const sel = c.members.find((m) => m.user_id === selRaw) ?? c.members.find((m) => m.user_id === jag) ?? c.members[0];
  const namn = (m: typeof sel) => (m ? m.display_name || (m.user_id === jag ? 'Du' : 'Utan namn') : '');
  const spara = async (role: string, perms: Partial<Record<PermKey, boolean>>, expires: string | null | undefined = undefined) => {
    if (!sel) return;
    setFel(null);
    // Byter man roll till gäst gäller det en vecka; annars behålls nuvarande tid.
    try { await setMember(sel.user_id, role, perms, expires === undefined ? sel.expires_at : expires); } catch (e) { setFel(e instanceof Error ? e.message : 'Kunde inte spara.'); }
  };
  const kanAndra = agare && sel && sel.role !== 'agare';
  const utgar = sel?.expires_at ? Date.parse(sel.expires_at) : null;
  const datum = (t: number) => new Date(t).toLocaleDateString('sv-SE', { weekday: 'short', day: 'numeric', month: 'short' });
  const tillgang = (dagar: number | null) => {
    if (!sel) return;
    // Till och med kvällen den sista dagen.
    const t = dagar === null ? null : (() => { const d = new Date(); d.setDate(d.getDate() + dagar); d.setHours(23, 59, 0, 0); return d.toISOString(); })();
    setFel(null);
    void setMember(sel.user_id, sel.role, sel.perms ?? {}, t).catch((e) => setFel(e instanceof Error ? e.message : 'Kunde inte spara.'));
  };
  const p = sel?.perms ?? {};
  return (
    <div className="skarm lista-skarm">
      <Header title="Behörigheter" backTo="/installningar" backLabel="Inställningar" status={`${c.members.length} ${c.members.length === 1 ? 'person' : 'personer'} · ${c.household.name}`} />
      <div className="medlemmar">
        {c.members.map((x, i) => (
          <button key={x.user_id} className="medlem tryck" aria-pressed={sel?.user_id === x.user_id} onClick={() => setSel(x.user_id)}>
            <span className="medlem-ava" style={{ background: FARG[i % FARG.length], boxShadow: sel?.user_id === x.user_id ? '0 0 0 3px #18191B, 0 0 0 5px #FFFFFF' : 'none' }}>{namn(x).slice(0, 1).toUpperCase()}</span>
            <span className="medlem-namn">{namn(x)}</span>
            <span className="medlem-roll">{x.expires_at && Date.parse(x.expires_at) < Date.now() ? 'Utgången' : x.expires_at ? `t.o.m. ${new Date(x.expires_at).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })}` : ROLLER.find((r) => r[0] === x.role)?.[1] ?? 'Medlem'}</span>
          </button>
        ))}
        {agare && (
          <button className="medlem tryck bjud" onClick={() => go('/konto')}>
            <span className="medlem-ava plus"><Icon name="plus" size={22} stroke={2} /></span>
            <span className="medlem-namn">Bjud in</span>
          </button>
        )}
      </div>
      <HemmaNu agare={agare} />
      {sel && (
        <>
          <div className="vald">
            <span className="vald-namn">{namn(sel)}{sel.user_id === jag ? ' (du)' : ''}</span>
            <span className="rad-sub">{utgar ? (utgar < Date.now() ? `Tillgången gick ut ${datum(utgar)}` : `Tillgång till och med ${datum(utgar)}`) : ROLLER.find((r) => r[0] === sel.role)?.[2]}</span>
          </div>
          {kanAndra && (
            <>
              <SectionLabel>Tillgång</SectionLabel>
              <div className="chips" style={{ padding: '0 16px' }} role="group" aria-label="Tillgång">
                {([[0, 'I dag'], [7, 'En vecka'], [30, 'En månad'], [null, 'Tills vidare']] as const).map(([d, l]) => {
                  const dygn = (t: number) => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime(); };
                  const on = d === null ? !utgar : !!utgar && utgar > Date.now() && Math.round((dygn(utgar) - dygn(Date.now())) / 86400000) === d;
                  return <Chip key={l} on={on} onClick={() => tillgang(d)}>{l}</Chip>;
                })}
              </div>
              <p className="fotnot" style={{ margin: '6px 16px 0' }}>När tiden gått ut kommer {namn(sel)} inte längre åt hemmet, kamerorna eller inställningarna. Du kan förlänga när som helst.</p>
            </>
          )}
          {kanAndra && (
            <>
              <SectionLabel>Roll</SectionLabel>
              <div className="chips" style={{ padding: '0 16px' }}>
                {ROLLER.filter(([k]) => k !== 'agare').map(([k, l]) => <Chip key={k} on={sel.role === k} onClick={() => void spara(k, MALL[k], k === 'gast' ? (() => { const d = new Date(); d.setDate(d.getDate() + 7); d.setHours(23, 59, 0, 0); return d.toISOString(); })() : null)}>{l}</Chip>)}
              </div>
            </>
          )}
          {sel.role !== 'agare' && (kanAndra || sel.user_id === jag) && <Dorrkoder userId={sel.user_id} namn={namn(sel)} giltigTill={sel.expires_at} agare={!!kanAndra} />}
          <SectionLabel>Får styra</SectionLabel>
          <div className="rader">
            {RIGHTS.map(([k, label, yes, no]) => {
              const on = sel.role === 'agare' || p[k] !== false;
              return <Row key={k} label={label} sub={on ? yes : no} right={<Switch on={on} label={label} locked={!kanAndra} onToggle={() => void spara(sel.role, { ...MALL.vuxen, ...p, [k]: !on })} />} />;
            })}
          </div>
          {fel && <p className="konto-fel" role="alert" style={{ margin: '8px 16px' }}>{fel}</p>}
          <p className="fotnot">{agare ? 'Ändringar gäller direkt i den personens telefon. Kamerorna spärras även i molnet, så händelser och klipp syns inte utan behörighet.' : 'Bara ägaren kan ändra behörigheter.'}</p>
        </>
      )}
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
    ['/hushallet', 'shield', 'Behörigheter', cloud.household ? `${cloud.members.length} ${cloud.members.length === 1 ? 'person' : 'personer'} · vem får styra vad` : 'Kräver ett delat hushåll'],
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
  const cloud = useCloud();
  const [f, setF] = useState<EventCat | 'allt'>('allt');
  // Telefonens egna händelser och det Agir Hub gjort i huset, i samma lista.
  const hubb = cloud.logg.map((h) => ({ id: `h${h.id}`, at: Date.parse(h.at), cat: h.cat as EventCat, title: h.title, sub: h.sub, byAgir: true, done: false, action: undefined as (typeof s.events)[number]['action'] }));
  const alla = [...s.events, ...hubb];
  const today = alla.filter((e) => new Date(e.at).toDateString() === new Date().toDateString());
  const list = alla.sort((a, b) => b.at - a.at).filter((e) => f === 'allt' || e.cat === f);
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
