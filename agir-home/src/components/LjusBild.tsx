import type { CSSProperties, ReactNode } from 'react';
import { roomLamps, roomLevel } from './Ljus';
import { roomPhoto } from '../home/photos';
import { toneOf } from '../home/tones';
import type { AppState } from '../state/store';

/** Rummets ljus just nu: 0–1, färgton och om något ändrades nyss någon annanstans. */
export function rumsLjus(s: AppState, room: string) {
  const lamps = roomLamps(s, room);
  const lv = roomLevel(s, lamps);
  const tone = lamps.map((l) => s.devices[l.id]?.tone).find(Boolean);
  const nu = Date.now();
  const puls = lamps.some((l) => nu - (s.puls[l.id] ?? 0) < 2600);
  return { niva: lv.on ? Math.max(0.12, lv.value / 100) : 0, rgb: toneOf(tone).rgb, puls, harLampor: lamps.length > 0 };
}

/**
 * Rummets foto som följer ljuset i realtid – Agirs bild eller kundens eget foto, det spelar ingen roll.
 * Släckt: mörkt med nattskugga. Tänt: ljusare ju högre ljusstyrka, med glöd i lampornas färgton.
 */
export function LjusBild({ s, room, className = '', children, extra }: { s: AppState; room: string; className?: string; children?: ReactNode; extra?: string }) {
  const foto = roomPhoto(s.photos, room);
  const { niva, rgb, puls, harLampor } = rumsLjus(s, room);
  // Rum utan lampor (t.ex. ett förråd) visas som de är. Ögat uppfattar ljus ungefär som roten ur
  // ljusstyrkan, så även dämpat ljus ska se tydligt tänt ut.
  const ljus = !harLampor ? 1 : niva > 0 ? Math.min(1, 0.35 + 0.65 * Math.sqrt(niva)) : 0;
  const stil = { '--ljus': ljus, '--glod': `rgb(${rgb})` } as CSSProperties;
  return (
    <div className={'ljusbild' + (puls ? ' puls' : '') + (className ? ` ${className}` : '')} style={stil} data-ljus={Math.round(ljus * 100)}>
      {foto ? <div className="ljusbild-foto" style={{ backgroundImage: `${extra ? `${extra}, ` : ''}url(${foto})` }} /> : <div className="ljusbild-foto tom" />}
      <div className="ljusbild-natt" aria-hidden="true" />
      <div className="ljusbild-glod" aria-hidden="true" />
      {children}
    </div>
  );
}
