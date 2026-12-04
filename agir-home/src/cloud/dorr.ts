/**
 * Ringklockan: en kameratelefon vid dörren ringer på hos hushållet.
 * Privat realtidskanal per hushåll (dorr-<household_id>) för appar som är öppna,
 * och push (hög prioritet, gäller en minut) till telefoner där appen är stängd.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import { cloudAlert, getCloud, sb } from '.';

export interface Ringning { camId: string; name: string; at: number; from: string }
const jag = Math.random().toString(36).slice(2, 10);

async function kanal(): Promise<RealtimeChannel> {
  const hh = getCloud().household;
  if (!hh) throw new Error('Logga in och välj hushåll först.');
  await sb.realtime.setAuth((await sb.auth.getSession()).data.session?.access_token ?? null);
  return sb.channel(`dorr-${hh.id}`, { config: { private: true, broadcast: { self: false } } });
}

async function anslut(ch: RealtimeChannel) {
  await new Promise<void>((res, rej) => ch.subscribe((st) => {
    if (st === 'SUBSCRIBED') res();
    if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') rej(new Error('Kunde inte nå Agir-molnet.'));
  }));
}

/** Dörrsidan: ring på, och få veta när någon svarar. */
export async function dorrklocka(camId: string, name: string, onSvar: (vem: string) => void, bild?: () => string | null) {
  const ch = await kanal();
  let senaste: number | null = null;
  ch.on('broadcast', { event: 'svarat' }, ({ payload }) => {
    const p = payload as { camId: string; vem: string };
    if (p.camId !== camId) return;
    onSvar(p.vem);
    // Ringningen räknas som besvarad i kamerahändelserna.
    if (senaste) void sb.from('camera_events').update({ answered_by: p.vem }).eq('id', senaste);
  });
  await anslut(ch);
  return {
    ring: async () => {
      const r: Ringning = { camId, name, at: Date.now(), from: jag };
      await ch.send({ type: 'broadcast', event: 'ring', payload: r });
      // Varje ringning sparas med en bild, så att missade ringningar syns i Kamerahändelser.
      const c = getCloud();
      if (c.household && c.user) {
        const { data } = await sb.from('camera_events').insert({ household_id: c.household.id, camera: name, image: bild?.() ?? null, created_by: c.user.id, kind: 'ring' }).select('id').single();
        senaste = data?.id ?? null;
      }
      await cloudAlert('ring', `Det ringer på · ${name}`, 'Tryck för att se vem det är och svara.', `/?ring=${camId}`).catch(() => null);
    },
    stop: () => { void sb.removeChannel(ch); },
  };
}

/** Hemmets telefoner: lyssna efter ringningar och tala om när någon har svarat. */
export async function lyssnaPaRing(onRing: (r: Ringning) => void, onSvarat: (camId: string, vem: string) => void) {
  const ch = await kanal();
  ch.on('broadcast', { event: 'ring' }, ({ payload }) => onRing(payload as Ringning));
  ch.on('broadcast', { event: 'svarat' }, ({ payload }) => { const p = payload as { camId: string; vem: string }; onSvarat(p.camId, p.vem); });
  await anslut(ch);
  return {
    svara: (camId: string, vem: string) => { void ch.send({ type: 'broadcast', event: 'svarat', payload: { camId, vem } }); },
    stop: () => { void sb.removeChannel(ch); },
  };
}

/** En kort tvåtonssignal, som en dörrklocka. */
export function plingPlong() {
  try {
    const ac = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const ton = (f: number, t: number) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, ac.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.35, ac.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.9);
      o.connect(g).connect(ac.destination); o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 1);
    };
    ton(784, 0); ton(622, 0.45);
    setTimeout(() => void ac.close(), 2000);
  } catch { /* inget ljud */ }
  navigator.vibrate?.([300, 120, 300]);
}
