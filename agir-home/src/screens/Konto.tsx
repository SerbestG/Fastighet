import { useState } from 'react';
import { Header, Row, SectionLabel } from '../components/ui';
import { Logo } from '../components/Logo';
import { toast } from '../components/toast';
import { HOME } from '../home/model';
import {
  cloudAlert, createHousehold, delaInbjudan, sparadInbjudan, disablePush, enablePush, joinHousehold, leaveHousehold, newInviteCode, PUSH_URL,
  resetPassword, setDisplayName, signIn, signOut, signUp, useCloud,
} from '../cloud';
import { clock } from '../state/derived';
import { hubLever, useApp } from '../state/store';
import { loadHAConfig } from '../devices';

const ROLL: Record<string, string> = { agare: 'Ägare', vuxen: 'Vuxen', barn: 'Barn', gast: 'Gäst' };

/** Kör en åtgärd med "Vänta …" och visar felet som en rad i stället för att krascha. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>, ok?: string) => {
    setBusy(true); setErr(null);
    try { await f(); if (ok) toast(ok); } catch (e) { setErr(e instanceof Error ? e.message : 'Något gick fel.'); } finally { setBusy(false); }
  };
  return { busy, err, run };
}

export function Konto() {
  const c = useCloud();
  return (
    <div className="skarm lista-skarm hem4 konto">
      <Header title="Konto" backTo="/installningar" backLabel="Inställningar" status={c.user ? c.user.email ?? '' : 'Dela hemmet med familjen'} />
      {c.status === 'start' ? <p className="fotnot">Ansluter till Agir-molnet …</p>
        : !c.user ? <Inloggning />
          : !c.household ? <UtanHushall />
            : <MittHushall />}
    </div>
  );
}

function Inloggning() {
  const inbjuden = sparadInbjudan();
  const [mode, setMode] = useState<'in' | 'ny'>(() => (sparadInbjudan() ? 'ny' : 'in'));
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const a = useAction();
  const ok = /\S+@\S+\.\S+/.test(email) && pw.length >= 6;
  const submit = () => a.run(async () => {
    if (mode === 'in') await signIn(email.trim(), pw);
    else { const r = await signUp(email.trim(), pw); if (r.needsConfirm) setSent(email.trim()); }
  });
  if (sent) return (
    <div className="konto-block">
      <Logo width={120} />
      <p className="konto-text">Vi har skickat en länk till <b>{sent}</b>. Tryck på den för att bekräfta, och logga sedan in här.</p>
      <button className="knapp-fylld" onClick={() => { setSent(null); setMode('in'); }}>Jag har bekräftat</button>
    </div>
  );
  return (
    <form className="konto-block" onSubmit={(e) => { e.preventDefault(); if (ok) void submit(); }}>
      <Logo width={120} />
      {inbjuden && <p className="konto-text"><b>Du är inbjuden till ett hem.</b> Logga in eller skapa ett konto, så går du med i nästa steg.</p>}
      <p className="konto-text">Med ett konto delar alla i hushållet samma scener, scheman, knappar och foton, och får varningar i telefonen även när appen är stängd.</p>
      <div className="hem4-scener konto-flikar" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'in'} className={'scenknapp' + (mode === 'in' ? ' is-on' : '')} onClick={() => setMode('in')}>Logga in</button>
        <button type="button" role="tab" aria-selected={mode === 'ny'} className={'scenknapp' + (mode === 'ny' ? ' is-on' : '')} onClick={() => setMode('ny')}>Nytt konto</button>
      </div>
      <label className="falt-etikett" htmlFor="epost">E-post</label>
      <input id="epost" className="stor-input liten" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="namn@exempel.se" />
      <label className="falt-etikett" htmlFor="losen">Lösenord</label>
      <input id="losen" className="stor-input liten" type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Minst 6 tecken" />
      {a.err && <p className="konto-fel" role="alert">{a.err}</p>}
      <button className="knapp-fylld" type="submit" disabled={!ok || a.busy}>{a.busy ? 'Vänta …' : mode === 'in' ? 'Logga in' : 'Skapa konto'}</button>
      {mode === 'in' && (
        <button type="button" className="textknapp" disabled={!/\S+@\S+\.\S+/.test(email)} onClick={() => void a.run(() => resetPassword(email.trim()), 'Vi har skickat en länk för nytt lösenord.')}>Glömt lösenordet?</button>
      )}
    </form>
  );
}

function UtanHushall() {
  const c = useCloud();
  const [code, setCode] = useState(() => sparadInbjudan() ?? '');
  const a = useAction();
  return (
    <div className="konto-block">
      {c.error && <p className="konto-fel" role="alert">{c.error}</p>}
      <SectionLabel>Ditt hem</SectionLabel>
      <p className="konto-text">Skapa hushållet för {HOME.name}. Inställningarna i den här telefonen blir hushållets, och du blir ägare.</p>
      <button className="knapp-fylld" disabled={a.busy} onClick={() => void a.run(() => createHousehold(HOME.name), `${HOME.name} är skapat.`)}>Skapa {HOME.name}</button>
      <SectionLabel>Eller gå med</SectionLabel>
      <p className="konto-text">{sparadInbjudan() ? 'Du har fått en inbjudan. Koden är redan ifylld – tryck Gå med.' : 'Har någon i familjen redan skapat hemmet? Skriv in koden från deras app eller öppna länken de skickade.'}</p>
      <input className="stor-input kod" aria-label="Inbjudningskod" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 6))} placeholder="KOD" autoCapitalize="characters" />
      {a.err && <p className="konto-fel" role="alert">{a.err}</p>}
      <button className="knapp-linje bred" disabled={code.length !== 6 || a.busy} onClick={() => void a.run(() => joinHousehold(code), 'Du är med i hushållet.')}>Gå med</button>
      <button className="textknapp" onClick={() => void signOut()}>Logga ut</button>
    </div>
  );
}

function MittHushall() {
  const c = useCloud();
  const ownerName = useApp((s) => s.ownerName);
  const [visa, setVisa] = useState(false);
  const [sakert, setSakert] = useState(false);
  const a = useAction();
  const h = c.household!;
  const owner = h.role === 'agare';
  const me = c.members.find((m) => m.user_id === c.user?.id);
  const app = useApp((s) => s);
  const haCfg = loadHAConfig();
  const hubKommando = `Enklast: tillägget i Home Assistant
1. Inställningar → Tillägg → Tilläggsbutik → ⋮ → Förråd
   https://github.com/serbestg/fastighet#claude/exciting-hamilton-onhtmp
2. Installera Agir Hub, klistra in hubbnyckeln:
   ${c.hubToken ?? ''}
3. Starta.

Eller på en egen dator (Node 20+):
curl -O ${location.origin}/agir-hub.mjs
AGIR_HUB_TOKEN=${c.hubToken ?? ''} \\
HA_URL=${haCfg?.url ?? 'http://homeassistant.local:8123'} \\
HA_TOKEN=<din Home Assistant-token> \\
node agir-hub.mjs`;
  const ha = c.hubToken ? `rest_command:
  agir_larm:
    url: "${PUSH_URL}"
    method: POST
    headers:
      x-agir-hub: "${c.hubToken}"
      content-type: application/json
    payload: '{"kind": "{{ kind }}", "title": "{{ title }}", "body": "{{ body }}"}'` : '';
  return (
    <>
      <div className="konto-hus">
        <span className="hem4-rad">{ROLL[h.role] ?? 'Medlem'} · {c.synced ? `synkat ${clock(c.synced)}` : 'synkar …'}</span>
        <span className="konto-husnamn">{h.name}</span>
      </div>

      <SectionLabel>Medlemmar · {c.members.length}</SectionLabel>
      <div className="linjer">
        {c.members.map((m) => (
          <div key={m.user_id} className="linje">
            <span className="linje-main statisk">
              <span className="linje-namn">{m.display_name || (m.user_id === c.user?.id ? 'Du' : 'Utan namn')}{m.user_id === c.user?.id ? ' (du)' : ''}</span>
              <span className="linje-status">{ROLL[m.role]}</span>
            </span>
          </div>
        ))}
      </div>
      {me && !me.display_name && ownerName && <button className="textknapp konto-luft" onClick={() => void setDisplayName(ownerName)}>Visa mig som {ownerName}</button>}

      <SectionLabel>Bjud in</SectionLabel>
      <div className="konto-kod">
        <span className="konto-kodtext" aria-label={`Inbjudningskod ${h.invite_code.split('').join(' ')}`}>{h.invite_code}</span>
        <span className="fotnot inline">Skicka länken. Den som ska med loggar in eller skapar ett konto, och koden är redan ifylld.</span>
      </div>
      <button className="knapp-fylld konto-luft" onClick={() => void a.run(async () => { const r = await delaInbjudan(h.name, h.invite_code); if (r === 'kopierad') toast('Länken är kopierad. Klistra in den i ett sms.'); })}>Skicka inbjudan</button>
      {owner && <button className="textknapp konto-luft" onClick={() => void a.run(newInviteCode, 'Ny kod. Den gamla gäller inte längre.')}>Ny kod</button>}

      <SectionLabel>Push till den här telefonen</SectionLabel>
      <div className="rader">
        <Row label={c.push === 'pa' ? 'På' : c.push === 'saknas' ? 'Inte tillgängligt här' : 'Av'}
          sub={c.push === 'saknas' ? 'Lägg till Agir Home på hemskärmen och öppna den därifrån' : 'Läcka, larm och olåst dörr – även när appen är stängd'}
          right={c.push === 'saknas' ? null : c.push === 'pa'
            ? <button className="chip tryck" onClick={() => void a.run(disablePush, 'Push är avstängt i den här telefonen.')}>Stäng av</button>
            : <button className="chip tryck" onClick={() => void a.run(enablePush, 'Push är på.')}>Slå på</button>} />
        <Row label="Testa varning" sub="Skickas till alla i hushållet som har push på" right={
          <button className="chip tryck" onClick={() => void a.run(async () => { const r = await cloudAlert('test', 'Agir Home · test', `${ownerName || 'Någon'} testar varningar i ${h.name}.`, '/', true); if (!r) throw new Error('Kunde inte nå Agir-molnet.'); toast(`Skickat till ${r.sent} ${r.sent === 1 ? 'telefon' : 'telefoner'}.`); })}>Skicka</button>} />
      </div>

      {owner && c.hubToken && (
        <>
          <SectionLabel>Home Assistant och Agir Hub</SectionLabel>
          <p className="fotnot">Med hubbnyckeln kan huset själv skicka varningar, t.ex. när läckagevakten larmar mitt i natten. Lägg in det här i configuration.yaml och anropa <b>rest_command.agir_larm</b> från en automation.</p>
          {visa ? <pre className="konto-kodblock">{ha}</pre> : <button className="knapp-linje bred konto-luft" onClick={() => setVisa(true)}>Visa hubbnyckel</button>}
          <SectionLabel>Agir Hub dygnet runt</SectionLabel>
          <p className="fotnot">{hubLever(app)
            ? `Agir Hub kör scheman, automationer, smart laddning och larm dygnet runt · hördes av ${clock(app.hubSeen)}.`
            : 'Utan hubb körs automationerna bara när någon har appen öppen. Installera tillägget Agir Hub i Home Assistant, så sköter det hemmet även när alla telefoner är stängda. Allt hubben gör syns under Händelser.'}</p>
          {visa && <pre className="konto-kodblock">{hubKommando}</pre>}
          {!hubLever(app) && !haCfg && <p className="fotnot">Koppla först Home Assistant under Anslut, så kommer adressen och enheterna med här.</p>}
        </>
      )}

      {a.err && <p className="konto-fel" role="alert">{a.err}</p>}
      <div className="knapprad">
        <button className="knapp-linje" onClick={() => void signOut()}>Logga ut</button>
        <button className="knapp-linje" onClick={() => { if (sakert) void a.run(leaveHousehold, 'Du har lämnat hushållet.'); else { setSakert(true); setTimeout(() => setSakert(false), 4000); } }}>{sakert ? 'Tryck igen' : 'Lämna hushållet'}</button>
      </div>
    </>
  );
}
