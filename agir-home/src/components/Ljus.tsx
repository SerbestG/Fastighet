import { useRef, useState } from 'react';
import { isLightLike, type Placement } from '../home/model';
import { TONE_OPTIONS, toneOf } from '../home/tones';
import type { Tone } from '../devices/types';
import { allPlacements, setMany, type AppState } from '../state/store';
import { Icon } from './Icon';

/**
 * Tunt dimmerreglage. Dra var som helst – värdet följer fingret från där du började,
 * ett kort tryck hoppar dit. Rör sig fingret mest lodrätt får sidan scrolla.
 */
export function Dimmer({ value, on, onChange, label, tone, min = 1 }: {
  value: number; on: boolean; onChange: (v: number) => void; label: string; tone?: Tone; min?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; v: number; moved: boolean; id: number; dead: boolean } | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const v = live ?? (on ? value : 0);
  const f = Math.max(0, Math.min(1, v / 100));
  const c = toneOf(tone);
  const emit = (x: number) => {
    const n = Math.max(min, Math.min(100, Math.round(x)));
    setLive(n);
    onChange(n);
  };
  return (
    <div ref={ref} className={'dimmer' + (live !== null ? ' is-active' : '') + (on ? ' is-on' : '')} role="slider" tabIndex={0}
      aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-valuetext={on ? `${v} %` : 'Av'}
      style={{ ['--f' as string]: f, ['--ton' as string]: c.hex }}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, y: e.clientY, v: on ? value : 0, moved: false, id: e.pointerId, dead: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId || d.dead) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (!d.moved) {
          if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) { d.dead = true; return; }
          if (Math.abs(dx) < 5) return;
          d.moved = true;
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* äldre webbläsare */ }
        }
        emit(d.v + (dx / (ref.current?.getBoundingClientRect().width ?? 240)) * 100);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (d && d.id === e.pointerId && !d.moved && !d.dead) {
          const r = ref.current!.getBoundingClientRect();
          emit(((e.clientX - r.left) / r.width) * 100);
        }
        drag.current = null;
        setLive(null);
      }}
      onPointerCancel={() => { drag.current = null; setLive(null); }}
      onKeyDown={(e) => {
        const step: Record<string, number> = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 };
        if (step[e.key] === undefined) return;
        e.preventDefault();
        emit((on ? value : 0) + step[e.key]);
        setLive(null);
      }}>
      <span className="dimmer-spar" />
      <span className="dimmer-fyll" />
      <span className="dimmer-knopp" />
    </div>
  );
}

/** Rund strömknapp – röd när något är på. */
export function Kraft({ on, onClick, label, size = 40 }: { on: boolean; onClick: () => void; label: string; size?: number }) {
  return (
    <button className={'kraft2' + (on ? ' is-on' : '')} role="switch" aria-checked={on} aria-label={label} onClick={onClick}
      style={{ width: size, height: size }}>
      <Icon name="power" size={Math.round(size * 0.45)} stroke={2} />
    </button>
  );
}

/** Liten färgprick som växlar ljusets ton: varm → neutral → kall → dygnsrytm. */
export function TonKnapp({ tone, onPick, label }: { tone?: Tone; onPick: (t: Tone) => void; label: string }) {
  const i = Math.max(0, TONE_OPTIONS.findIndex((t) => t.id === (tone ?? 'warm')));
  const cur = TONE_OPTIONS[i];
  const next = TONE_OPTIONS[(i + 1) % TONE_OPTIONS.length];
  return (
    <button className="tonknapp" onClick={() => onPick(next.id)} aria-label={`${label}: ${cur.label}. Byt till ${next.label}`}>
      <span style={{ background: cur.id === 'auto' ? `conic-gradient(${TONE_OPTIONS.slice(0, 3).map((t) => t.dot).join(',')}, ${TONE_OPTIONS[0].dot})` : cur.dot }} />
      <small>{cur.label}</small>
    </button>
  );
}

/* ---------- rummets ljus som helhet ---------- */

/** Lamporna i ett rum: allt som ger ljus, plus utebelysningens relä. */
export const roomLamps = (s: AppState, room: string) =>
  allPlacements(s).filter((p) => p.room === room && (isLightLike(p) || (p.kind === 'relay' && /belysning|lampa|ljus/i.test(p.name))));

export function roomLevel(s: AppState, lamps: Placement[]) {
  const lit = lamps.filter((l) => s.devices[l.id]?.on);
  const dim = lit.filter((l) => isLightLike(l)).map((l) => s.devices[l.id].value);
  return { on: lit.length > 0, value: dim.length ? Math.round(dim.reduce((a, b) => a + b, 0) / dim.length) : lit.length ? 100 : 0, lit: lit.length };
}

export function setRoomLevel(lamps: Placement[], v: number) {
  setMany(Object.fromEntries(lamps.map((l) => [l.id, isLightLike(l) ? { on: v > 0, value: Math.max(1, v) } : { on: v > 0 }])));
}

export function toggleRoom(s: AppState, lamps: Placement[]) {
  const on = lamps.some((l) => s.devices[l.id]?.on);
  setMany(Object.fromEntries(lamps.map((l) => [l.id, on ? { on: false } : { on: true, ...(isLightLike(l) ? { value: s.devices[l.id]?.value || 70 } : {}) }])));
  navigator.vibrate?.(4);
}
