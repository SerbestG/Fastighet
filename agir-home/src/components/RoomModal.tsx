import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DeviceSheet } from './DeviceSheet';
import { RoomPanel } from './PlanScreen';

/** Ett rum som kort nedifrån – samma brickor som i 3D-huset. Svep ner eller tryck utanför för att stänga. */
export function RoomModal({ room, sel: initialSel = null, onClose }: { room: string; sel?: string | null; onClose: () => void }) {
  const [sel, setSel] = useState<string | null>(initialSel);
  const start = useRef<{ y: number; id: number } | null>(null);
  const [dy, setDy] = useState(0);
  return createPortal(
    <div className="dialog-bakgrund" onClick={onClose}>
      <div className="dialog rumsark" role="dialog" aria-modal="true" aria-label="Rum" onClick={(e) => e.stopPropagation()}
        style={dy ? { transform: `translateY(${dy}px)`, transition: 'none' } : undefined}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('[role=slider],button,a,input')) return;
          start.current = { y: e.clientY, id: e.pointerId };
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* äldre webbläsare */ }
        }}
        onPointerMove={(e) => { const st = start.current; if (st && st.id === e.pointerId) setDy(Math.max(0, e.clientY - st.y)); }}
        onPointerUp={() => { if (start.current && dy > 70) { if (sel) setSel(null); else onClose(); } start.current = null; setDy(0); }}
        onPointerCancel={() => { start.current = null; setDy(0); }}>
        <span className="ark-greppe" aria-hidden="true" />
        {sel ? <DeviceSheet id={sel} onClose={() => setSel(null)} /> : <RoomPanel id={room} onPick={setSel} onClose={onClose} />}
      </div>
    </div>,
    document.body,
  );
}
