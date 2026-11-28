import { go } from '../router';
import { Icon } from './Icon';

const TABS = [
  { to: '/', label: 'Hem', icon: 'home' as const },
  { to: '/agir', label: 'Agir', icon: 'spark' as const },
  { to: '/meny', label: 'Mer', icon: 'grid' as const },
];

/** Tre flikar: Hem, Agir (champagne, i mitten) och Mer. */
export function TabBar({ path }: { path: string }) {
  return (
    <nav className="flikar" aria-label="Huvudmeny">
      {TABS.map((t) => {
        const on = path === t.to;
        const agir = t.to === '/agir';
        return (
          <a key={t.to} href={t.to} className={'flik' + (on ? ' is-on' : '') + (agir ? ' flik-agir' : '')} aria-current={on ? 'page' : undefined}
            onClick={(e) => { e.preventDefault(); if (!on) go(t.to, { replace: true }); }}>
            <span className="flik-ikon"><Icon name={t.icon} size={agir ? 22 : 21} stroke={agir ? 1.6 : 1.7} /></span>
            <span className="flik-text">{t.label}</span>
          </a>
        );
      })}
    </nav>
  );
}
