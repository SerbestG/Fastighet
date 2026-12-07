import { useEffect } from 'react';
import { Header, Link } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { AgirOrb } from '../components/atmos/AgirOrb';
import { SUGGESTIONS } from '../agir/intents';
import { allaInsikter } from '../agir/insights';
import { orbLage } from '../agir/narvaro';
import { useSamtal } from '../agir/useSamtal';
import { allPlacements, homeScenes, useApp, type AppState } from '../state/store';
import { clock } from '../state/derived';

/** Styrning bor i Agir: allt som får huset att sköta sig självt. */
const STYRNING: { to: string; label: string; icon: IconName; antal: (s: AppState) => string }[] = [
  { to: '/scener', label: 'Scener', icon: 'spark', antal: (s) => String(homeScenes(s).length) },
  { to: '/schema', label: 'Schema', icon: 'sun', antal: (s) => String(s.schedules.filter((x) => x.on).length) },
  { to: '/automationer', label: 'När något händer', icon: 'clock', antal: (s) => String(s.automations.filter((a) => a.on).length) },
  { to: '/knappar', label: 'Knappar', icon: 'button', antal: (s) => String(allPlacements(s).filter((p) => p.kind === 'button').length) },
  { to: '/vagg', label: 'Agir Wall', icon: 'grid', antal: () => '' },
];

export function Agir() {
  const events = useApp((s) => s.events);
  const s = useApp((x) => x);
  const { msgs, text, setText, listening, interim, ask, mic, last, svaraPa } = useSamtal({
    efterSvar: () => window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }),
  });
  // Äldre genväg: /agir med agir.lyssna satt börjar lyssna direkt.
  useEffect(() => {
    let lyssna = false;
    try { lyssna = sessionStorage.getItem('agir.lyssna') === '1'; sessionStorage.removeItem('agir.lyssna'); } catch { /* ok */ }
    if (lyssna) mic();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const bradskande = allaInsikter(s, 'hem').some((i) => i.urgent);
  const log = events.filter((e) => e.byAgir).slice(0, 6);

  return (
    <div className="skarm lista-skarm agir-skarm">
      <Header title="Agir" noBack status="Skriv eller säg vad du vill · allt stannar i EU" />

      <div className="agir-hero">
        <AgirOrb lage={orbLage({ bradskande, lyssnar: listening })} storlek={128} />
        <span className="agir-rubrik" aria-live="polite">{listening ? (interim || 'Jag lyssnar …') : last ? last.text : 'Vad kan jag göra?'}</span>
        {last && !listening && last.detail && <span className="agir-svar in">{last.detail}</span>}
        {last?.confirm && !listening && (
          <span className="agir-bekrafta">
            <button className="textknapp stark" onClick={() => svaraPa(true)}>{last.confirm.label}</button>
            <button className="textknapp" onClick={() => svaraPa(false)}>Avbryt</button>
          </span>
        )}
      </div>

      <div className="forslag">
        {SUGGESTIONS.map((q) => <button key={q} className="chip tryck" onClick={() => ask(q)}>{q}</button>)}
      </div>

      {msgs.length > 2 && (
        <div className="chatt" aria-label="Tidigare i samtalet">
          {msgs.slice(0, -2).map((m, i) => (
            <div key={i} className={'bubbla ' + m.who}>{m.text}{m.detail && <span>{m.detail}</span>}</div>
          ))}
        </div>
      )}

      <span className="logg-rubrik">Styrning</span>
      <div className="aa-styrning agir-styrning">
        {STYRNING.map((x) => (
          <Link key={x.to} to={x.to} className="aa-styr tryck">
            <Icon name={x.icon} size={18} stroke={1.8} /><span>{x.label}</span><span className="aa-antal">{x.antal(s)}</span>
          </Link>
        ))}
      </div>

      <span className="logg-rubrik">Det här har Agir gjort själv idag</span>
      <div className="logg">
        {log.length === 0 && <span className="tom">Inget än. Agir lär sig huset från i dag och säger till när den har gjort något själv.</span>}
        {log.map((e) => (
          <div key={e.id} className="logg-rad">
            <span className="logg-tid">{clock(e.at)}</span>
            <span className="logg-text"><span>{e.title}</span><span className="rad-sub">{e.sub}</span></span>
          </div>
        ))}
      </div>

      <form className="agir-fot" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <input className="agir-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Skriv till Agir …" aria-label="Skriv till Agir" enterKeyHint="send" />
        {text.trim()
          ? <button className="mic" type="submit" aria-label="Skicka"><Icon name="send" size={22} stroke={1.6} /></button>
          : <button className={'mic' + (listening ? ' is-on' : '')} type="button" onClick={mic} aria-pressed={listening} aria-label={listening ? 'Sluta lyssna' : 'Prata med Agir'}><Icon name="mic" size={24} stroke={1.5} /></button>}
      </form>
    </div>
  );
}
