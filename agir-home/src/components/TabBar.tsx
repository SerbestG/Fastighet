import { go } from '../router';
import { Icon } from './Icon';

export const TAB_PATHS = ['/', '/rummen', '/automation', '/meny'];

const TABS = [
  { to: '/', label: 'Hem', icon: 'home' as const },
  { to: '/rummen', label: 'Rum', icon: 'grid' as const },
  { to: '/automation', label: 'Styrning', icon: 'spark' as const },
  { to: '/meny', label: 'Mer', icon: 'menu' as const },
];

/** Fyra flikar i en svävande kapsel. Den valda fliken visar sitt namn; Agir nås med mikrofonen på Hem. */
export function TabBar({ path }: { path: string }) {
  return (
    <nav className="flikar kapsel" aria-label="Huvudmeny">
      {TABS.map((t) => {
        const on = path === t.to;
        return (
          <a key={t.to} href={t.to} className={'flik' + (on ? ' is-on' : '')} aria-current={on ? 'page' : undefined} aria-label={t.label}
            onClick={(e) => { e.preventDefault(); if (!on) go(t.to, { replace: true }); }}>
            <span className="flik-ikon"><Icon name={t.icon} size={20} stroke={1.8} /></span>
            <span className="flik-text">{t.label}</span>
          </a>
        );
      })}
    </nav>
  );
}
