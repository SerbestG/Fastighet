import { sunTime } from './state/store';

export type Tema = 'auto' | 'sand' | 'sandljus' | 'fonster' | 'skog' | 'kvall';
export const TEMAN: { id: Tema; label: string; bg: string; dot: string }[] = [
  { id: 'auto', label: 'Auto', bg: 'linear-gradient(135deg, #F4EDE1 50%, #252522 50%)', dot: '#D6C7AC' },
  { id: 'sandljus', label: 'Sand ljus', bg: '#F4EDE1', dot: '#252522' },
  { id: 'sand', label: 'Sand', bg: '#252522', dot: '#D6C7AC' },
  { id: 'fonster', label: 'Fönster', bg: '#F2F3F5', dot: '#2F6BFF' },
  { id: 'skog', label: 'Skog', bg: '#0F1714', dot: '#F3B860' },
  { id: 'kvall', label: 'Kväll', bg: '#0A0A0A', dot: '#E8462F' },
];

/** Auto: ljus Sand från 07 tills solen går ner (dock tidigast 17), mörk Sand resten av dygnet. */
export function resolveTema(t: Tema, now = new Date()): Exclude<Tema, 'auto'> {
  if (t !== 'auto') return t;
  const [sh, sm] = sunTime('sunset', now).split(':').map(Number);
  const end = Math.max(sh * 60 + sm, 17 * 60);
  const m = now.getHours() * 60 + now.getMinutes();
  return m >= 7 * 60 && m < end ? 'sandljus' : 'sand';
}

const META: Record<Exclude<Tema, 'auto'>, string> = { sand: '#252522', sandljus: '#F4EDE1', fonster: '#F2F3F5', skog: '#0F1714', kvall: '#0A0A0A' };

export function applyTema(t: Tema) {
  const r = resolveTema(t);
  const root = document.documentElement;
  if (root.dataset.tema === r) return;
  root.dataset.tema = r;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META[r]);
}
