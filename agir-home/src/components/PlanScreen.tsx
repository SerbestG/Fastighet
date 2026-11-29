import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { insightFor, summaryLine, type Context } from '../agir/insights';
import { isLightLike, roomById, type Placement } from '../home/model';
import { toneOf } from '../home/tones';
import { deviceStatus } from '../state/derived';
import { placement, setDevice, snooze, useApp } from '../state/store';
import { DeviceSheet } from './DeviceSheet';
import { FloorPlan, roomStats, type Layer } from './FloorPlan';
import { Icon } from './Icon';

interface Props {
  ctx: Context;
  layer: Layer;
  top: ReactNode;
  /** Rad under rubriken – scener, larmläge eller nyckeltal. */
  chips?: ReactNode;
  defaultSel?: string | null;
}

/** Skärmarna med huset: Hem, Klimat, Energi, Säkerhet. */
export function PlanScreen({ ctx, layer, top, chips, defaultSel = null }: Props) {
  const s = useApp((x) => x);
  const [sel, setSel] = useState<string | null>(defaultSel);
  const [room, setRoom] = useState<string | null>(() => (defaultSel ? placement(defaultSel)?.room ?? null : null));

  // Byter man våning stängs det som hör till den andra våningen.
  useEffect(() => {
    const p = sel ? placement(sel) : null;
    if (p && p.floor !== s.view.floor) setSel(null);
    if (room && roomById(room)?.floor !== s.view.floor) setRoom(null);
  }, [s.view.floor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape stänger det översta: enhet → rum.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (sel) setSel(null); else if (room) setRoom(null);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [sel, room]);

  const close = () => { if (sel) setSel(null); else setRoom(null); };

  // Huset centreras i ytan ovanför kortet, hur högt kortet än är.
  const screenRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = screenRef.current;
    if (!root) return;
    let ro: ResizeObserver | null = null;
    const watch = () => {
      const ark = root.querySelector('.ark');
      ro?.disconnect();
      if (!ark) return;
      ro = new ResizeObserver(([e]) => root.style.setProperty('--ark-h', `${Math.round(e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height)}px`));
      ro.observe(ark);
    };
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(root, { childList: true });
    return () => { ro?.disconnect(); mo.disconnect(); };
  }, []);

  return (
    <div className="skarm plan-skarm" ref={screenRef}>
      <div className="plan-topp">
        {top}
        {chips}
      </div>

      <FloorPlan layer={layer} sel={sel} onSel={setSel} rsel={room} onRsel={setRoom} room={room} onRoom={setRoom} />

      <Sheet keyId={sel ?? (room ? 'r' + room : 'agir')} onSwipeDown={sel || room ? close : undefined}>
        {sel ? <DeviceSheet id={sel} onClose={() => setSel(null)} />
          : room ? <RoomPanel id={room} onPick={setSel} onClose={() => setRoom(null)} />
            : <AgirCard ctx={ctx} />}
      </Sheet>
    </div>
  );
}

function Sheet({ children, keyId, onSwipeDown }: { children: ReactNode; keyId: string; onSwipeDown?: () => void }) {
  const start = useRef<{ y: number; id: number } | null>(null);
  const [dy, setDy] = useState(0);
  return (
    <div className="ark" key={keyId} style={dy ? { transform: `translateY(${dy}px)`, transition: 'none' } : undefined}
      onPointerDown={(e) => {
        if (!onSwipeDown || (e.target as HTMLElement).closest('[role=slider],button,a')) return;
        start.current = { y: e.clientY, id: e.pointerId };
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* äldre webbläsare */ }
      }}
      onPointerMove={(e) => { const st = start.current; if (st && st.id === e.pointerId) setDy(Math.max(0, e.clientY - st.y)); }}
      onPointerUp={() => { if (start.current && dy > 70) onSwipeDown?.(); start.current = null; setDy(0); }}
      onPointerCancel={() => { start.current = null; setDy(0); }}>
      {onSwipeDown && <span className="ark-greppe" aria-hidden="true" />}
      {children}
    </div>
  );
}

/** En rad från Agir: vad som är viktigast just nu, och en knapp om något bör göras. */
function AgirCard({ ctx }: { ctx: Context }) {
  const s = useApp((x) => x);
  const ins = insightFor(s, ctx);
  return (
    <>
      <span className="agir-kicker"><Icon name="spark" size={12} stroke={2} />Agir · {summaryLine(s, ctx)}</span>
      <span className="agir-text" aria-live="polite">{ins.text}</span>
      {ins.action && (
        <div className="agir-handling">
          <button className="knapp-acc liten tryck" onClick={ins.action.run}>{ins.action.label}</button>
          {!ins.urgent && <button className="knapp-ghost liten tryck" onClick={() => snooze(ins.id)}>Inte nu</button>}
        </div>
      )}
    </>
  );
}

/** Det som går att slå av och på med ett tryck. Resten öppnar sina inställningar. */
const quick = (p: Placement) => isLightLike(p) || ['relay', 'plug', 'media', 'blind'].includes(p.kind);

/** Rummet: alla enheter som stora brickor. Tryck = av/på, pilen = justera. */
export function RoomPanel({ id, onPick, onClose }: { id: string; onPick: (id: string) => void; onClose: () => void }) {
  const s = useApp((x) => x);
  const R = roomById(id)!;
  const r = roomStats(s, id);
  const anyOn = r.lamps.some((l) => s.devices[l.id]?.on);
  const toggle = (p: Placement) => {
    const d = s.devices[p.id];
    if (!d) return;
    if (p.kind === 'blind') setDevice(p.id, { on: true, value: d.value > 0 ? 0 : 100 });
    else setDevice(p.id, { on: !d.on, ...(isLightLike(p) ? { value: d.value || 70 } : {}) });
    navigator.vibrate?.(4);
  };
  return (
    <>
      <div className="ark-huvud">
        <div className="ark-titlar">
          <span className="ark-kicker acc">{[r.temp, r.lamps.length ? `${r.lit} av ${r.lamps.length} lampor tända` : null].filter(Boolean).join(' · ') || R.area}</span>
          <span className="ark-namn">{R.name}</span>
        </div>
        <div className="ark-hornet">
          {r.lamps.length > 0 && (
            <button className="timerchip tryck" onClick={() => r.lamps.forEach((l) => setDevice(l.id, { on: !anyOn, value: s.devices[l.id]?.value || 70 }))}>
              <Icon name="power" size={14} stroke={2} />{anyOn ? 'Släck alla' : 'Tänd alla'}
            </button>
          )}
          <button className="stang" onClick={onClose} aria-label="Stäng rummet"><Icon name="close" size={16} stroke={1.5} /></button>
        </div>
      </div>
      <div className="brickor">
        {r.dv.map((p) => {
          const d = s.devices[p.id];
          const on = !!d && (p.kind === 'blind' ? d.value > 0 : quick(p) ? d.on : true);
          const lit = isLightLike(p) && d?.on;
          const t = lit ? toneOf(d.tone) : null;
          return (
            <div key={p.id} className={'bricka' + (quick(p) && on ? ' pa' : '')} style={t ? { boxShadow: `inset 0 0 0 1px rgba(${t.rgb},0.35), 0 0 24px rgba(${t.rgb},0.18)` } : undefined}>
              <button className="bricka-main tryck" onClick={() => (quick(p) ? toggle(p) : onPick(p.id))}
                aria-pressed={quick(p) ? on : undefined} aria-label={`${p.name}, ${deviceStatus(p, s)}${quick(p) ? '. Tryck för att slå ' + (on ? 'av' : 'på') : ''}`}>
                <span className="bricka-ikon" style={t ? { background: t.hex, color: '#2A1A08' } : undefined}><Icon name={p.kind} size={17} stroke={1.8} /></span>
                <span className="bricka-text"><span className="bricka-namn">{p.name}</span><span className="bricka-sub">{deviceStatus(p, s)}</span></span>
              </button>
              {quick(p) && <button className="bricka-mer tryck" onClick={() => onPick(p.id)} aria-label={`Justera ${p.name}`}><Icon name="chevron" size={16} stroke={2} /></button>}
            </div>
          );
        })}
      </div>
    </>
  );
}
