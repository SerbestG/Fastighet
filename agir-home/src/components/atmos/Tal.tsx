/**
 * Rullande tal: siffror som ändras glider in, oförändrade står still.
 * Tabulära siffror så att inget hoppar i sidled. Står still vid reducerad rörelse (CSS).
 */
export function Tal({ text, className = '', label }: { text: string; className?: string; label?: string }) {
  return (
    <span className={'at-tal' + (className ? ' ' + className : '')} aria-label={label ?? text} role="text">
      {[...text].map((c, i) => <span key={i + ':' + c} className={/\d/.test(c) ? 'at-tal-siffra' : 'at-tal-tecken'} aria-hidden="true">{c}</span>)}
    </span>
  );
}
