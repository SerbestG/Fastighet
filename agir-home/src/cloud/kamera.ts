/**
 * En telefon som kamera: livebild direkt mellan telefoner med WebRTC.
 * Agir-molnet förmedlar bara uppkopplingen (privat kanal per hushåll) – bilden går direkt
 * mellan telefonerna och sparas ingenstans.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import { cloudAlert, getCloud, PUBLIC_KEY, sb, TURN_URL } from '.';

const STUN: RTCIceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
let iceCache: { at: number; servers: RTCIceServer[]; turn: boolean } | null = null;
/** ICE-servrar från Agir-molnet: STUN alltid, TURN (relä) när det är uppsatt – då fungerar bilden även mellan olika nät. */
export async function iceConfig(): Promise<RTCConfiguration & { turn: boolean }> {
  if (iceCache && Date.now() - iceCache.at < 3600_000) return { iceServers: iceCache.servers, turn: iceCache.turn };
  try {
    const tok = (await sb.auth.getSession()).data.session?.access_token;
    const r = await fetch(TURN_URL, { headers: { Authorization: `Bearer ${tok}`, apikey: PUBLIC_KEY } });
    const j = await r.json() as { iceServers: RTCIceServer[]; turn: boolean };
    iceCache = { at: Date.now(), servers: j.iceServers?.length ? j.iceServers : STUN, turn: !!j.turn };
  } catch { iceCache = { at: Date.now(), servers: STUN, turn: false }; }
  return { iceServers: iceCache.servers, turn: iceCache.turn };
}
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

export interface Sandare { stop: () => void; stream: MediaStream; viewers: () => number; setLarm: (on: boolean) => void; camId: string }

/**
 * Rörelse i bilden: jämför små gråskalebilder två gånger i sekunden. Ändras mer än ~6 % av
 * bilden två gånger i rad räknas det som rörelse. Minst en minut mellan larmen.
 */
function rorelsevakt(stream: MediaStream, onRorelse: (bild: string) => void) {
  // Videon måste ligga på sidan för att webbläsare (t.ex. Safari) ska spela upp den.
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.autoplay = true; v.setAttribute('aria-hidden', 'true');
  Object.assign(v.style, { position: 'fixed', left: '0', top: '0', width: '2px', height: '2px', opacity: '0', pointerEvents: 'none' });
  document.body.appendChild(v);
  v.srcObject = stream; void v.play().catch(() => {});
  const W = 64, H = 48;
  const liten = document.createElement('canvas'); liten.width = W; liten.height = H;
  const ctx = liten.getContext('2d', { willReadFrequently: true })!;
  let forra: Uint8Array | null = null, i_rad = 0, senast = 0, pa = false;
  const t = window.setInterval(() => {
    if (!pa || !v.videoWidth) return;
    ctx.drawImage(v, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const g = new Uint8Array(W * H);
    for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
    if (forra) {
      let n = 0;
      for (let i = 0; i < g.length; i++) if (Math.abs(g[i] - forra[i]) > 28) n++;
      i_rad = n / g.length > 0.06 ? i_rad + 1 : 0;
      if (i_rad >= 2 && Date.now() - senast > 60_000) {
        senast = Date.now(); i_rad = 0;
        const stor = document.createElement('canvas');
        const sk = Math.min(1, 640 / v.videoWidth);
        stor.width = Math.round(v.videoWidth * sk); stor.height = Math.round(v.videoHeight * sk);
        stor.getContext('2d')!.drawImage(v, 0, 0, stor.width, stor.height);
        onRorelse(stor.toDataURL('image/jpeg', 0.6));
      }
    }
    forra = g;
  }, 500);
  return { setPa: (x: boolean) => { pa = x; forra = null; i_rad = 0; }, stop: () => { window.clearInterval(t); v.srcObject = null; v.remove(); } };
}

/** Sparar rörelsen med bild i hushållets kamerahändelser och skickar push till de andra. */
/** Spelar in ~10 sekunder från rörelsen och sparar klippet i hushållets privata lagring. */
async function spelaInKlipp(stream: MediaStream, hh: string, eventId: number) {
  if (typeof MediaRecorder === 'undefined') return;
  const typ = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
  if (!typ) return;
  const bitar: Blob[] = [];
  const rec = new MediaRecorder(new MediaStream(stream.getVideoTracks()), { mimeType: typ, videoBitsPerSecond: 600_000 });
  rec.ondataavailable = (e) => { if (e.data.size) bitar.push(e.data); };
  const klart = new Promise<void>((r) => { rec.onstop = () => r(); });
  rec.start(1000);
  await new Promise((r) => setTimeout(r, 10_000));
  if (rec.state !== 'inactive') rec.stop();
  await klart;
  const mime = typ.startsWith('video/mp4') ? 'video/mp4' : 'video/webm';
  const blob = new Blob(bitar, { type: mime });
  if (!blob.size) return;
  const vag = `${hh}/${eventId}-${Date.now()}.${mime === 'video/mp4' ? 'mp4' : 'webm'}`;
  const { error } = await sb.storage.from('kameraklipp').upload(vag, blob, { contentType: mime });
  if (!error) await sb.from('camera_events').update({ clip: vag }).eq('id', eventId);
}

async function larmaRorelse(kamera: string, bild: string, stream: MediaStream, onLarm?: () => void) {
  const c = getCloud();
  if (!c.household || !c.user) return;
  const { data: ev } = await sb.from('camera_events').insert({ household_id: c.household.id, camera: kamera, image: bild, created_by: c.user.id }).select('id').single();
  if (ev?.id) void spelaInKlipp(stream, c.household.id, ev.id).catch(() => {});
  await cloudAlert('larm', `Rörelse: ${kamera}`, `Kameran i ${kamera.toLowerCase()} såg rörelse ${new Date().toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })}. Tryck för att se bilden.`, '/kamerahandelser').catch(() => null);
  onLarm?.();
}

export async function startSandare(name: string, onViewers: (n: number) => void, facing: 'environment' | 'user' = 'environment', onLarm?: () => void): Promise<Sandare> {
  const video = { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } };
  // Mikrofon för att höra rummet och kunna prata med den som står vid kameran. Nekas den sänds bara bild.
  const stream = await navigator.mediaDevices.getUserMedia({ video, audio: { echoCancellation: true, noiseSuppression: true } })
    .catch(() => navigator.mediaDevices.getUserMedia({ video, audio: false }));
  const hogtalare = new Audio();
  hogtalare.autoplay = true;
  const camId = id();
  const peers = new Map<string, RTCPeerConnection>();
  const ch: RealtimeChannel = await kanal(`kam-${camId}`);
  const send = (event: string, payload: Signal) => ch.send({ type: 'broadcast', event, payload });
  const rapport = () => onViewers([...peers.values()].filter((p) => p.connectionState === 'connected').length);

  ch.on('broadcast', { event: 'vill-se' }, async ({ payload }) => {
    const p = payload as Signal;
    if (p.to !== camId) return;
    peers.get(p.from)?.close();
    const pc = new RTCPeerConnection(await iceConfig());
    peers.set(p.from, pc);
    stream.getVideoTracks().forEach((t) => pc.addTrack(t, stream));
    // Ljudet går åt båda hållen: rummet till den som tittar, och den som tittar kan prata tillbaka.
    const mic = stream.getAudioTracks()[0];
    if (mic) pc.addTransceiver(mic, { direction: 'sendrecv', streams: [stream] });
    else pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.ontrack = (e) => { if (e.track.kind === 'audio') { hogtalare.srcObject = new MediaStream([e.track]); void hogtalare.play().catch(() => {}); } };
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

  const vakt = rorelsevakt(stream, (bild) => { void larmaRorelse(name, bild, stream, onLarm); });

  return {
    stream,
    camId,
    viewers: () => peers.size,
    setLarm: (on) => vakt.setPa(on),
    stop: () => {
      vakt.stop();
      peers.forEach((p) => p.close());
      peers.clear();
      stream.getTracks().forEach((t) => t.stop());
      hogtalare.srcObject = null;
      void ch.untrack();
      void sb.removeChannel(ch);
      void lock?.release().catch(() => {});
    },
  };
}

/* ---------- titta ---------- */

export interface Tittare { stop: () => void; titta: (camId: string, onStream: (s: MediaStream | null, status: string) => void) => void; prata: (on: boolean) => Promise<boolean> }

/** Följer vilka kameror som sänder i hushållet just nu. */
export async function startTittare(onKameror: (k: KameraInfo[]) => void): Promise<Tittare> {
  const me = id();
  const ch = await kanal(`tittare-${me}`);
  let pc: RTCPeerConnection | null = null;
  let cb: ((s: MediaStream | null, status: string) => void) | null = null;
  let current = '';
  let minMic: MediaStreamTrack | null = null;
  const send = (event: string, payload: Signal) => ch.send({ type: 'broadcast', event, payload });
  const ljudSandare = () => pc?.getTransceivers().find((t) => t.receiver.track.kind === 'audio')?.sender ?? null;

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
    pc = new RTCPeerConnection(await iceConfig());
    pc.ontrack = (e) => cb?.(e.streams[0], 'Live');
    pc.onicecandidate = (e) => { if (e.candidate) void send('ice', { to: p.from, from: me, ice: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc?.connectionState === 'failed') cb?.(null, 'Ingen förbindelse. Prova med båda telefonerna på samma wifi.');
    };
    await pc.setRemoteDescription(p.sdp);
    // Gör ljudkanalen tvåvägs, så att "Prata" kan slås på senare utan ny uppkoppling.
    pc.getTransceivers().filter((t) => t.receiver.track.kind === 'audio').forEach((t) => { t.direction = 'sendrecv'; });
    if (minMic) await ljudSandare()?.replaceTrack(minMic.enabled ? minMic : null);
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
    prata: async (on) => {
      if (on && !minMic) {
        try { minMic = (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })).getAudioTracks()[0]; }
        catch { return false; }
      }
      if (minMic) minMic.enabled = on;
      await ljudSandare()?.replaceTrack(on ? minMic : null);
      return true;
    },
    stop: () => { minMic?.stop(); minMic = null; pc?.close(); pc = null; void sb.removeChannel(ch); },
  };
}
