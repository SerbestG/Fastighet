import type { AlarmMode, DeviceState } from '../devices/types';

export interface Scene {
  id: string;
  label: string;
  dot: string;
  patches: Record<string, Partial<DeviceState>>;
  alarm?: AlarmMode;
  /** Släck allt annat ljus i huset – även lampor som lagts till senare. */
  offOthers?: boolean;
  /** Vad Agir säger när scenen startas. */
  say: string;
  /** All golvvärme i sparläge (följer elpriset). */
  eco?: boolean;
  /** Närvarosimulering på (lampor tänds och släcks som om någon vore hemma). */
  simulera?: boolean;
}

const off = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { on: false }]));

/** Scener på Hem – för Djurhuden 8. */
export const HOME_SCENES: Scene[] = [
  { id: 'hemma', label: 'Hemma', dot: '#FFB35C', say: 'Välkommen hem. Köket och entrén är tända och larmet är avstängt.',
    patches: { l2: { on: true, value: 70 }, st1: { on: true, value: 50 }, l4: { on: true, value: 40 }, k1: { on: true } },
    alarm: 'off' },
  { id: 'borta', label: 'Borta', dot: '#E6CFA6', say: 'Huset är låst och larmat, och allt ljus är släckt.',
    patches: { ...off('m1', 'r1', 'p2'), k1: { on: true } }, offOthers: true, alarm: 'full' },
  { id: 'natt', label: 'Natt', dot: '#A78BFA', say: 'God natt. Allt är låst och entrén lyser svagt om någon går upp.',
    patches: { l4: { on: true, value: 5 }, k1: { on: true }, b1: { on: true, value: 0 }, m1: { on: false } }, offOthers: true,
    alarm: 'perimeter' },
  { id: 'film', label: 'Film', dot: '#F472B6', say: 'Filmdags. Köket är nedsläckt och högtalaren på.',
    patches: { l2: { on: true, value: 15, tone: 'warm' }, st1: { on: true, value: 10, tone: 'warm' }, l4: { on: false }, l1: { on: false }, m1: { on: true, value: 60 } } },
  { id: 'morgon', label: 'Morgon', dot: '#FFE2B8', say: 'Mjukt morgonljus i köket och entrén.',
    patches: { l2: { on: true, value: 50, tone: 'neutral' }, st1: { on: true, value: 60 }, l4: { on: true, value: 30 } } },
  { id: 'middag', label: 'Middag', dot: '#FFB35C', say: 'Varmt ljus i köket, dämpat i entrén.',
    patches: { l2: { on: true, value: 60, tone: 'warm' }, st1: { on: true, value: 40, tone: 'warm' }, l4: { on: true, value: 20 } } },
  { id: 'avkoppling', label: 'Avkoppling', dot: '#D6A77A', say: 'Dämpat varmt ljus och lugn musik.',
    patches: { l2: { on: true, value: 30, tone: 'warm' }, st1: { on: true, value: 20, tone: 'warm' }, l4: { on: false }, m1: { on: true, value: 25 } } },
  { id: 'semester', label: 'Semester', dot: '#8FB3C9', say: 'Huset är låst och larmat, golvvärmen följer elpriset och lamporna tänds ibland som om någon vore hemma.',
    patches: { ...off('m1', 'r1', 'p2'), k1: { on: true } }, offOthers: true, alarm: 'full', eco: true, simulera: true },
];

/** Ljusscener – används av automationer (Morgon och Middag finns bland husets scener ovan). */
export const LIGHT_SCENES: Scene[] = [
  { id: 'dag', label: 'Dag', dot: '#FFFFFF', say: 'Fullt ljus i köket.',
    patches: { l2: { on: true, value: 90 }, st1: { on: true, value: 80 } } },
  { id: 'lnatt', label: 'Natt', dot: '#A78BFA', say: 'Allt släckt utom entrén på 5 %.',
    patches: { l4: { on: true, value: 5 } }, offOthers: true },
];

export const ALARM_MODES: { id: AlarmMode; label: string; dot: string }[] = [
  { id: 'off', label: 'Avlarmat', dot: '#6C6E72' },
  { id: 'perimeter', label: 'Skalskydd', dot: '#F0A030' },
  { id: 'full', label: 'Fullt larm', dot: '#E5484D' },
];

