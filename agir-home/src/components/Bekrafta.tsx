import { useSyncExternalStore } from 'react';

/**
 * Bekräftelse för det som inte går att ångra i efterhand: låsa upp dörren och stänga av larmet.
 * Svaret skickas till servern, som först då ger ut en engångsbekräftelse (60 sekunder, bara för den här
 * personen, enheten och åtgärden). Utan den låser servern inte upp.
 */
type Fraga = { id: number; rubrik: string; text: string; knapp: string; svara: (ja: boolean) => void };
let aktuell: Fraga | null = null;
const subs = new Set<() => void>();
const meddela = () => subs.forEach((f) => f());

export function fraga(rubrik: string, text: string, knapp: string): Promise<boolean> {
  aktuell?.svara(false);
  return new Promise((resolve) => {
    const f: Fraga = { id: Date.now(), rubrik, text, knapp, svara: (ja) => { if (aktuell === f) { aktuell = null; meddela(); } resolve(ja); } };
    aktuell = f;
    meddela();
  });
}

export function Bekrafta() {
  const f = useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => aktuell);
  if (!f) return null;
  return (
    <div className="bekrafta-yta" role="dialog" aria-modal="true" aria-labelledby="bekrafta-rubrik" onClick={() => f.svara(false)}>
      <div key={f.id} className="bekrafta" onClick={(e) => e.stopPropagation()}>
        <b id="bekrafta-rubrik">{f.rubrik}</b>
        <span>{f.text}</span>
        <div className="bekrafta-knappar">
          <button className="textknapp" onClick={() => f.svara(false)}>Avbryt</button>
          <button className="knapp-fylld" autoFocus onClick={() => f.svara(true)}>{f.knapp}</button>
        </div>
      </div>
    </div>
  );
}
