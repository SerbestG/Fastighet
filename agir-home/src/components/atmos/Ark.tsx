import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Halvark nerifrån. Stängs med Esc, tryck utanför eller genom att dra ner handtaget.
 * Fokus flyttas in när arket öppnas och tillbaka när det stängs.
 */
export function Ark({ open, onClose, label, children, className = '' }: { open: boolean; onClose: () => void; label: string; children: ReactNode; className?: string }) {
  const ark = useRef<HTMLDivElement>(null);
  const forra = useRef<Element | null>(null);
  const drag = useRef<{ y0: number; dy: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    forra.current = document.activeElement;
    const el = ark.current;
    const forsta = el?.querySelector<HTMLElement>('[data-autofokus], button, input, [href], [tabindex]:not([tabindex="-1"])');
    forsta?.focus({ preventScroll: true });
    const tangent = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      if (e.key === 'Tab' && el) {
        const f = [...el.querySelectorAll<HTMLElement>('button, input, [href], [tabindex]:not([tabindex="-1"])')].filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return;
        const a = f[0], b = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); b.focus(); }
        else if (!e.shiftKey && document.activeElement === b) { e.preventDefault(); a.focus(); }
      }
    };
    document.addEventListener('keydown', tangent);
    const html = document.documentElement; const ov = html.style.overflow; html.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', tangent); html.style.overflow = ov; (forra.current as HTMLElement | null)?.focus?.({ preventScroll: true }); };
  }, [open, onClose]);

  if (!open) return null;
  const satt = (dy: number) => { if (ark.current) ark.current.style.transform = dy ? `translateY(${dy}px)` : ''; };
  return createPortal(
    <div className="at-ark-yta" onClick={onClose}>
      <div ref={ark} className={'at-ark' + (className ? ' ' + className : '')} role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>
        <div className="at-ark-handtag" aria-hidden="true"
          onPointerDown={(e) => { drag.current = { y0: e.clientY, dy: 0 }; (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (!drag.current) return; drag.current.dy = Math.max(0, e.clientY - drag.current.y0); satt(drag.current.dy); }}
          onPointerUp={() => { const d = drag.current; drag.current = null; if (d && d.dy > 90) onClose(); else satt(0); }}
          onPointerCancel={() => { drag.current = null; satt(0); }}><span /></div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
