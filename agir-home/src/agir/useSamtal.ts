import { useEffect, useRef, useState } from 'react';
import { toast } from '../components/toast';
import { handle, type Reply } from './intents';

/**
 * Samtalet med Agir: text, röst och bekräftelser. Delas av Agir-sidan och Agir-arket.
 * Tolkning och åtgärder sker i intents.ts – här finns bara samtalets tillstånd.
 * Upplåsning och avlarmning kräver alltid ett uttryckligt "ja" (Reply.confirm) innan något körs.
 */
export interface Msg { who: 'du' | 'agir'; text: string; detail?: string; confirm?: Reply['confirm'] }

type SR = { lang: string; interimResults: boolean; onresult: (e: { results: { 0: { transcript: string }; isFinal: boolean }[] }) => void; onend: () => void; onerror: () => void; start: () => void; stop: () => void };
const SpeechRec = typeof window === 'undefined' ? undefined : (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;

export const kanLyssna = () => !!SpeechRec;

function speak(text: string) {
  try {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'sv-SE';
    u.rate = 1.02;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch { /* tyst */ }
}

export function useSamtal({ efterSvar }: { efterSvar?: () => void } = {}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const rec = useRef<SR | null>(null);
  const voice = useRef(false);

  useEffect(() => () => rec.current?.stop(), []);

  const ask = (q: string) => {
    const t = q.trim();
    if (!t) return;
    // Skriver man medan Agir lyssnar ska svaret synas, inte "Jag lyssnar …".
    if (!voice.current && rec.current && listening) { rec.current.onresult = () => {}; rec.current.stop(); setListening(false); setInterim(''); }
    const r: Reply = handle(t);
    setMsgs((m) => [...m.map((x) => ({ ...x, confirm: undefined })), { who: 'du', text: t }, { who: 'agir', text: r.title, detail: r.detail, confirm: r.confirm }]);
    setText('');
    efterSvar?.();
    if (voice.current) { speak(`${r.title} ${r.detail}`); voice.current = false; }
  };

  const mic = () => {
    if (listening) { rec.current?.stop(); setListening(false); return; }
    if (!SpeechRec) {
      // Ingen röstigenkänning här (t.ex. Firefox) – säg det i stället för att låtsas.
      toast('Den här webbläsaren kan inte lyssna. Skriv i rutan, eller använd tangentbordets mikrofon.');
      return;
    }
    const r = new SpeechRec();
    r.lang = 'sv-SE';
    r.interimResults = true;
    r.onresult = (e) => {
      const res = e.results[e.results.length - 1];
      setInterim(res[0].transcript);
      if (res.isFinal) { voice.current = true; ask(res[0].transcript); setInterim(''); }
    };
    r.onend = () => { setListening(false); setInterim(''); };
    r.onerror = () => { setListening(false); setInterim(''); };
    rec.current = r;
    setListening(true);
    r.start();
  };

  const last = msgs.filter((m) => m.who === 'agir').slice(-1)[0];
  /** Bekräfta eller avbryt en åtgärd som Agir väntar med (lås upp, larma av). */
  const svaraPa = (ja: boolean) => {
    const c = last?.confirm; if (!c) return;
    const r: Reply = ja ? c.run() : { title: 'Okej, jag låter bli.', detail: '' };
    setMsgs((m) => [...m.map((x) => ({ ...x, confirm: undefined })), { who: 'du', text: ja ? c.label : 'Avbryt' }, { who: 'agir', text: r.title, detail: r.detail }]);
  };

  return { msgs, text, setText, listening, interim, ask, mic, last, svaraPa };
}
