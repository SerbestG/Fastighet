import type { CSSProperties } from 'react';
import { Icon } from './Icon';
import { isLightLike, type Placement } from '../home/model';
import { placera } from '../home/hotspots';
import { lasVisning, setDevice, type AppState } from '../state/store';
import { vantarPa } from '../state/visning';
import { fmtTemp } from '../state/derived';

const vaxlas = (p: Placement) => isLightLike(p) || p.kind === 'plug' || p.kind === 'relay';

function kort(p: Placement, s: AppState): string {
  const d = s.devices[p.id];
  if (!d) return '';
  if (p.kind === 'lock') return lasVisning(p.id, s).status;
  if (p.kind === 'window') return d.on ? 'Stängt' : 'Öppet';
  if (p.kind === 'heat') return typeof d.reading === 'number' ? fmtTemp(d.reading) : d.on ? fmtTemp(d.value) : 'Av';
  if (isLightLike(p)) return d.on ? `${d.value} %` : 'Av';
  return d.on ? 'På' : 'Av';
}

/**
 * Enheterna som glasbubblor där de sitter i rummets foto. Lampor och uttag tänds och släcks med ett
 * tryck (väntande läge visas som väntande). Lås, fönster och värme öppnar detaljerna – lås och larm
 * styrs bara där de alltid styrts, med samma bekräftelser som förut.
 */
export function EnhetsBubblor({ s, rum, enheter, onOpen }: { s: AppState; rum: string; enheter: Placement[]; onOpen: (id: string) => void }) {
  const placerade = placera(enheter.filter((p) => s.devices[p.id]), rum, !!s.photos[rum]);
  return (
    <div className="bubblor">
      {placerade.map(({ e: p, x, y }, i) => {
        const d = s.devices[p.id];
        const vantar = vantarPa(p.id, s);
        const varde = vantar ? 'Väntar…' : kort(p, s);
        const pa = p.kind === 'lock' ? lasVisning(p.id, s).last : p.kind === 'window' ? !d.on : d.on;
        const varn = (p.kind === 'window' && !d.on) || (p.kind === 'lock' && lasVisning(p.id, s).varn);
        // Arket täcker fotots nedersta kant, så bubblorna trycks ihop mot övre delen.
        const stil = { left: `${x}%`, top: `${6 + y * 0.8}%`, animationDelay: `${120 + i * 90}ms` } as CSSProperties;
        const label = vaxlas(p)
          ? `${p.name}: ${vantar ? 'väntar på bekräftelse' : d.on ? `på${isLightLike(p) ? ` ${d.value} procent` : ''}` : 'av'}. Tryck för att ${d.on ? 'stänga av' : 'slå på'}`
          : `${p.name}: ${varde}. Visa detaljer`;
        return (
          <button key={p.id} className={'bubbla-enhet' + (pa ? ' is-on' : '') + (vantar ? ' vantar' : '') + (varn ? ' varn' : '')} style={stil} aria-label={label}
            onClick={() => (vaxlas(p) ? setDevice(p.id, { on: !d.on, ...(isLightLike(p) ? { value: d.value || 70 } : {}) }) : onOpen(p.id))}>
            <span className="bubbla-ikon"><Icon name={p.kind === 'lock' && !pa ? 'unlock' : p.kind} size={20} stroke={1.8} /></span>
            <span className="bubbla-varde" aria-hidden="true">{varde}</span>
          </button>
        );
      })}
    </div>
  );
}
