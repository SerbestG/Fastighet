/**
 * En telefon som kamera: livebild direkt mellan telefoner med WebRTC.
 * Agir-molnet förmedlar bara uppkopplingen (privat kanal per hushåll) – bilden går direkt
 * mellan telefonerna och sparas ingenstans.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getCloud, sb } from '.';

const ICE: RTCConfiguration = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };
const id = () => Math.random().toString(36).slice(2, 10);

export interface KameraInfo { camId: string; name: string; since: number }

async function kanal(roll: string) {
  const hh = getCloud().household;
  if (!hh) throw new Error('Logga in och välj hushåll först.');
  await sb.realtime.setAuth((await sb.auth.getSession()).data.session?.access_token ?? null);
  return sb.channel(`kamera-${hh.id}`, { config: { private: true, broadcast: { self: false }, presence: { key: roll } } });
}

type Signal = { to: string; from: string; sdp?: RTCSessionDescriptionInit; ice?: RTCIceCandidateInit };

/* ---------- sända ---------- */

export interface Sandare { stop: () => void; stream: MediaStream; viewers: () => number }

export async function startSandare(name: string, onViewers: (n: number) => void, facing: 'environment' | 'user' = 'environment'): Promise<Sandare> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  const camId = id();
  const peers = new Map<string, RTCPeerConnection>();
  const ch: RealtimeChannel = await kanal(`kam-${camId}`);
  const send = (event: string, payload: Signal) => ch.send({ type: 'broadcast', event, payload });
  const rapport = () => onViewers([...peers.values()].filter((p) => p.connectionState === 'connected').length);

  ch.on('broadcast', { event: 'vill-se' }, async ({ payload }) => {
    const p = payload as Signal;
    if (p.to !== camId) return;
    peers.get(p.from)?.close();
    const pc = new RTCPeerConnection(ICE);
    peers.set(p.from, pc);
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.onicecandidate = (e) => { if (e.candidate) void send('ice', { to: p.from, from: camId, ice: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) { pc.close(); peers.delete(p.from); }
      rapport();
    };
    await pc.setLocalDescription(await pc.createOffer());
    void send('offer', { to: p.from, from: camId, sdp: pc.localDescription!.toJSON() });
  });
  ch.on('broadcast', { event: 'answer' }, async ({ payload }) => {
    const p = payload as Signal;
    if (p.to === camId && p.sdp) await peers.get(p.from)?.setRemoteDescription(p.sdp);
  });
  ch.on('broadcast', { event: 'ice' }, async ({ payload }) => {
    const p = payload as Signal;
    if (p.to === camId && p.ice) await peers.get(p.from)?.addIceCandidate(p.ice).catch(() => {});
  });
  await new Promise<void>((res, rej) => ch.subscribe((s) => {
    if (s === 'SUBSCRIBED') { void ch.track({ camId, name, since: Date.now() } satisfies KameraInfo); res(); }
    if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') rej(new Error('Kunde inte nå Agir-molnet.'));
  }));

  // Håll skärmen tänd medan telefonen är kamera.
  let lock: { release: () => Promise<void> } | null = null;
  try { lock = await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null; } catch { /* stöds inte */ }

  return {
    stream,
    viewers: () => peers.size,
    stop: () => {
      peers.forEach((p) => p.close());
      peers.clear();
      stream.getTracks().forEach((t) => t.stop());
      void ch.untrack();
      void sb.removeChannel(ch);
      void lock?.release().catch(() => {});
    },
  };
}

/* ---------- titta ---------- */

export interface Tittare { stop: () => void; titta: (camId: string, onStream: (s: MediaStream | null, status: string) => void) => void }

/** Följer vilka kameror som sänder i hushållet just nu. */
export async function startTittare(onKameror: (k: KameraInfo[]) => void): Promise<Tittare> {
  const me = id();
  const ch = await kanal(`tittare-${me}`);
  let pc: RTCPeerConnection | null = null;
  let cb: ((s: MediaStream | null, status: string) => void) | null = null;
  let current = '';
  const send = (event: string, payload: Signal) => ch.send({ type: 'broadcast', event, payload });

  ch.on('presence', { event: 'sync' }, () => {
    const st = ch.presenceState<KameraInfo>();
    const list = Object.values(st).flat().filter((x) => x.camId).map(({ camId, name, since }) => ({ camId, name, since }));
    onKameror(list);
    if (current && !list.some((k) => k.camId === current)) cb?.(null, 'Kameran slutade sända.');
  });
  ch.on('broadcast', { event: 'offer' }, async ({ payload }) => {
    const p = payload as Signal;
    if (p.to !== me || p.from !== current || !p.sdp) return;
    pc?.close();
    pc = new RTCPeerConnection(ICE);
    pc.ontrack = (e) => cb?.(e.streams[0], 'Live');
    pc.onicecandidate = (e) => { if (e.candidate) void send('ice', { to: p.from, from: me, ice: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc?.connectionState === 'failed') cb?.(null, 'Ingen förbindelse. Prova med båda telefonerna på samma wifi.');
    };
    await pc.setRemoteDescription(p.sdp);
    await pc.setLocalDescription(await pc.createAnswer());
    void send('answer', { to: p.from, from: me, sdp: pc.localDescription!.toJSON() });
  });
  ch.on('broadcast', { event: 'ice' }, async ({ payload }) => {
    const p = payload as Signal;
    if (p.to === me && p.ice) await pc?.addIceCandidate(p.ice).catch(() => {});
  });
  await new Promise<void>((res, rej) => ch.subscribe((s) => {
    // Den som tittar anmäler sig också – annars skickar kanalen ingen lista över kameror.
    if (s === 'SUBSCRIBED') { void ch.track({ viewer: me }); res(); }
    if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') rej(new Error('Kunde inte nå Agir-molnet.'));
  }));

  return {
    titta: (camId, onStream) => {
      current = camId; cb = onStream;
      onStream(null, 'Ansluter …');
      void send('vill-se', { to: camId, from: me });
    },
    stop: () => { pc?.close(); pc = null; void sb.removeChannel(ch); },
  };
}
