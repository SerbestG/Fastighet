import { useEffect } from 'react';
import { go, usePath } from '../router';
import { Ark } from '../components/atmos/Ark';
import { AgirOrb } from '../components/atmos/AgirOrb';
import { Icon, type IconName } from '../components/Icon';
import { allaInsikter, lugnRapport, type Context } from '../agir/insights';
import { SUGGESTIONS } from '../agir/intents';
import { forslagFor, orbLage, rumIKontext, sammanhang, stangAgir, useAgirArk } from '../agir/narvaro';
import { kanLyssna, useSamtal } from '../agir/useSamtal';
import { roomById } from '../home/model';
import { allPlacements, homeScenes, useApp } from '../state/store';

const STYRNING: { to: string; label: string; icon: IconName }[] = [
  { to: '/scener', label: 'Scener', icon: 'spark' },
  { to: '/schema', label: 'Schema', icon: 'sun' },
  { to: '/automationer', label: 'När något händer', icon: 'clock' },
  { to: '/knappar', label: 'Knappar', icon: 'button' },
];

/**
 * Agir över det du tittar på. Vet vilket rum eller vilken vy du är i, säger vad den lägger märke till
 * just nu (ur verkligt läge) och tar emot röst eller text. Upplåsning och avlarmning kräver ett "ja".
 */
export function AgirArk() {
  const ark = useAgirArk();
  const path = usePath();
  const s = useApp((x) => x);
  const samtal = useSamtal();
  const { listening, interim, last, ask, mic, svaraPa, text, setText } = samtal;

  // Håll in orben (eller mikrofonen på Hem): lyssna direkt.
  useEffect(() => { if (ark.open && ark.lyssna && !listening) mic(); }, [ark.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // Byter man vy stänger arket.
  useEffect(() => { stangAgir(); }, [path]);

  if (!ark.open) return null;
  const ctx = sammanhang(path);
  const rumId = rumIKontext(path, window.location.search);
  const rum = rumId ? roomById(rumId) : undefined;
  const insCtx: Context = ctx === 'rum' ? 'hem' : ctx;
  const insikter = allaInsikter(s, insCtx).slice(0, 3);
  const lugn = insikter.length ? null : lugnRapport(s, insCtx);
  const forslag = forslagFor(ctx, rum?.def ?? null, SUGGESTIONS);
  const antal = allPlacements(s).length;
  const ga = (to: string) => { stangAgir(); go(to); };

  return (
    <Ark open onClose={stangAgir} label="Agir" className="aa">
      <div className="aa-topp">
        <AgirOrb lage={orbLage({ bradskande: insikter.some((i) => i.urgent), lyssnar: listening })} storlek={52} />
        <span className="aa-vem">
          <b>Agir</b>
          <span>{s.online ? `Håller koll på ${antal} enheter` : 'Ingen kontakt med huset just nu'}{rum ? ` · ${rum.name}` : ''}</span>
        </span>
        <button className="aa-stang tryck" onClick={stangAgir} aria-label="Stäng Agir"><Icon name="close" size={18} stroke={1.8} /></button>
      </div>

      <div className="aa-svar" aria-live="polite">
        {listening ? <p className="aa-rubrik">{interim || 'Jag lyssnar …'}</p>
          : last ? <>
            <p className="aa-rubrik">{last.text}</p>
            {last.detail && <p className="aa-detalj">{last.detail}</p>}
            {last.confirm && (
              <span className="aa-bekrafta">
                <button className="aa-knapp stark tryck" onClick={() => svaraPa(true)}>{last.confirm.label}</button>
                <button className="aa-knapp tryck" onClick={() => svaraPa(false)}>Avbryt</button>
              </span>
            )}
          </> : null}
      </div>

      {!last && !listening && (
        <div className="aa-iakttagelser">
          {insikter.map((i) => (
            <div key={i.id} className={'aa-iakttagelse' + (i.urgent ? ' varn' : '')}>
              <p>{i.text}</p>
              {i.action && <button className="aa-knapp stark tryck" onClick={() => i.action!.run()}>{i.action.label}</button>}
            </div>
          ))}
          {lugn && <div className="aa-iakttagelse lugn"><p>{lugn.text}</p></div>}
        </div>
      )}

      <div className="aa-forslag" role="group" aria-label="Förslag">
        {forslag.map((f) => <button key={f} className="aa-chip tryck" onClick={() => ask(f)}>{f}</button>)}
      </div>

      <form className="aa-fot" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <input className="aa-input" value={text} onChange={(e) => setText(e.target.value)} placeholder={rum ? `Säg något om ${rum.def} …` : 'Säg eller skriv till Agir …'} aria-label="Skriv till Agir" enterKeyHint="send" />
        {text.trim()
          ? <button className="aa-mic tryck" type="submit" aria-label="Skicka"><Icon name="send" size={20} stroke={1.7} /></button>
          : <button className={'aa-mic tryck' + (listening ? ' is-on' : '')} type="button" onClick={mic} aria-pressed={listening} aria-label={listening ? 'Sluta lyssna' : kanLyssna() ? 'Prata med Agir' : 'Röst saknas i den här webbläsaren'}><Icon name="mic" size={20} stroke={1.7} /></button>}
      </form>

      <div className="aa-rubrik-liten">Styrning</div>
      <div className="aa-styrning">
        {STYRNING.map((x) => (
          <button key={x.to} className="aa-styr tryck" onClick={() => ga(x.to)}>
            <Icon name={x.icon} size={18} stroke={1.8} /><span>{x.label}</span>
            {x.to === '/scener' && <span className="aa-antal">{homeScenes(s).length}</span>}
            {x.to === '/schema' && <span className="aa-antal">{s.schedules.filter((y) => y.on).length}</span>}
            {x.to === '/automationer' && <span className="aa-antal">{s.automations.filter((y) => y.on).length}</span>}
          </button>
        ))}
      </div>
      <button className="aa-hela tryck" onClick={() => ga('/agir')}>Öppna Agir <Icon name="chevron" size={16} stroke={1.8} /></button>
    </Ark>
  );
}
