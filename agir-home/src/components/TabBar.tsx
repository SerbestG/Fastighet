import { useRef } from 'react';
import { go } from '../router';
import { Icon } from './Icon';
import { AgirOrb } from './atmos/AgirOrb';
import { oppnaAgir, orbLage, useAgirArk } from '../agir/narvaro';
import { allaInsikter } from '../agir/insights';
import { useApp } from '../state/store';
import type { IconName } from './Icon';

type Tab = { to: string; label: string; icon: IconName };

export const TAB_PATHS = ['/', '/rummen', '/agir', '/energi', '/meny'];

const VANSTER: Tab[] = [
  { to: '/', label: 'Hem', icon: 'home' },
  { to: '/rummen', label: 'Rum', icon: 'grid' },
];
const HOGER: Tab[] = [
  { to: '/energi', label: 'Energi', icon: 'bolt' },
  { to: '/meny', label: 'Mer', icon: 'menu' },
];

function Flik({ t, path }: { t: Tab; path: string }) {
  const on = path === t.to;
  return (
    <a href={t.to} className={'flik' + (on ? ' is-on' : '')} aria-current={on ? 'page' : undefined} aria-label={t.label}
      onClick={(e) => { e.preventDefault(); if (!on) go(t.to, { replace: true }); }}>
      <span className="flik-ikon"><Icon name={t.icon} size={20} stroke={1.8} /></span>
      <span className="flik-text">{t.label}</span>
    </a>
  );
}

/**
 * Hem · Rum · Agir · Energi · Mer. Agir i mitten är ingen flik utan en närvaro:
 * tryck öppnar Agir över det du tittar på, håll in så lyssnar Agir direkt.
 */
export function TabBar({ path }: { path: string }) {
  const s = useApp((x) => x);
  const ark = useAgirArk();
  const bradskande = allaInsikter(s, 'hem').some((i) => i.urgent);
  const hall = useRef<{ t: number; lang: boolean } | null>(null);
  const pa = path === '/agir' || ark.open;
  const tryck = () => {
    if (hall.current?.lang) { hall.current = null; return; }
    hall.current = null;
    if (path === '/agir') { document.querySelector<HTMLInputElement>('.agir-input')?.focus(); return; }
    oppnaAgir();
  };
  return (
    <nav className="flikar kapsel at-flikar" aria-label="Huvudmeny">
      {VANSTER.map((t) => <Flik key={t.to} t={t} path={path} />)}
      <button type="button" className={'at-flik-agir' + (pa ? ' is-on' : '')} aria-label={bradskande ? 'Agir – något behöver dig' : 'Agir'} aria-haspopup="dialog"
        onPointerDown={() => { const h = { t: window.setTimeout(() => { h.lang = true; oppnaAgir({ lyssna: true }); }, 480), lang: false }; hall.current = h; }}
        onPointerUp={() => { if (hall.current) window.clearTimeout(hall.current.t); }}
        onPointerLeave={() => { if (hall.current) window.clearTimeout(hall.current.t); }}
        onContextMenu={(e) => e.preventDefault()}
        onClick={tryck}>
        <AgirOrb lage={orbLage({ bradskande })} storlek={40} />
      </button>
      {HOGER.map((t) => <Flik key={t.to} t={t} path={path} />)}
    </nav>
  );
}
