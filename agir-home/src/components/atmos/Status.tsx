import type { ReactNode } from 'react';

export type StatusLage = 'bekraftad' | 'vantar' | 'varn' | 'av';

/** Statusprick + text. "Väntar" pulserar och sägs alltid ut i text – aldrig bara med färg. */
export function Status({ lage, children }: { lage: StatusLage; children: ReactNode }) {
  return (
    <span className={'at-status at-status-' + lage}>
      <span className="at-status-prick" aria-hidden="true" />
      <span className="at-status-text">{children}</span>
    </span>
  );
}
