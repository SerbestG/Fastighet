import type { HTMLAttributes, ReactNode } from 'react';

/** Glasyta i tre nivåer: 1 svag (chips), 2 kort, 3 ark och dialoger. Faller tillbaka på tät yta utan glas. */
export function Yta({ niva = 2, className = '', children, ...rest }: { niva?: 1 | 2 | 3; className?: string; children?: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return <div className={`at-yta at-yta-${niva}${className ? ' ' + className : ''}`} {...rest}>{children}</div>;
}
