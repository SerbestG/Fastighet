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

export interface Sandare { stop: () => void; stream: MediaStream; viewers: () => number; setLarm: (on: boolean) => void; setMask: (m: Mask) => void; bild: () => string | null; camId: string }

/** Rutnät för ytor som rörelsevakten ska hoppa över: 8 × 6 rutor, true = ignorera. */
export const MASK_W = 8, MASK_H = 6;
export type Mask = boolean[];

/** Tar en stillbild (JPEG, högst 640 px bred) ur en spelande video. */
function stillbild(v: HTMLVideoElement) {
  const c = document.createElement('canvas');
  const sk = Math.min(1, 640 / (v.videoWidth || 640));
  c.width = Math.round((v.videoWidth || 640) * sk); c.height = Math.round((v.videoHeight || 480) * sk);
  c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.6);
}

/**
 * Rörelse i bilden: jämför små gråskalebilder två gånger i sekunden. Ändras mer än ~6 % av
 * de bevakade rutorna två gånger i rad räknas det som rörelse. Minst en minut mellan larmen.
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
  let mask: Mask = [];
  // Vilka pixlar som räknas, utifrån rutnätet.
  const bevakad = (i: number) => !mask[Math.floor((i % W) / (W / MASK_W)) + MASK_W * Math.floor(Math.floor(i / W) / (H / MASK_H))];
  const t = window.setInterval(() => {
    if (!pa || !v.videoWidth) return;
    ctx.drawImage(v, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const g = new Uint8Array(W * H);
    for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
    if (forra) {
      let n = 0, tot = 0;
      for (let i = 0; i < g.length; i++) {
        if (!bevakad(i)) continue;
        tot++;
        if (Math.abs(g[i] - forra[i]) > 28) n++;
      }
      i_rad = tot && n / tot > 0.06 ? i_rad + 1 : 0;
      if (i_rad >= 2 && Date.now() - senast > 60_000) {
        senast = Date.now(); i_rad = 0;
        onRorelse(stillbild(v));
      }
    }
    forra = g;
  }, 500);
  return {
    setPa: (x: boolean) => { pa = x; forra = null; i_rad = 0; },
    setMask: (m: Mask) => { mask = m; forra = null; },
    bild: () => (v.videoWidth ? stillbild(v) : null),
    stop: () => { window.clearInterval(t); v.srcObject = null; v.remove(); },
  };
}

/**
 * Inspelning med tid före rörelsen: tre inspelare körs omlott, var och en i 15 sekunder och en ny var
 * femte sekund. Vid rörelse behålls den som startade 5–10 sekunder tidigare – klippet visar då
 * 5–10 sekunder före och 5–10 sekunder efter rörelsen. Körs bara när rörelselarmet är på.
 */
function klippbuffert(stream: MediaStream) {
  const typ = typeof MediaRecorder === 'undefined' ? undefined
    : ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((x) => MediaRecorder.isTypeSupported(x));
  interface Spar { rec: MediaRecorder; start: number; bitar: Blob[]; behall: ((b: Blob) => void) | null }
  let aktiva: Spar[] = [];
  let timer: number | undefined;
  const ny = () => {
    if (!typ) return;
    const rec = new MediaRecorder(new MediaStream(stream.getVideoTracks()), { mimeType: typ, videoBitsPerSecond: 600_000 });
    const sp: Spar = { rec, start: Date.now(), bitar: [], behall: null };
    rec.ondataavailable = (e) => { if (e.data.size) sp.bitar.push(e.data); };
    rec.onstop = () => {
      aktiva = aktiva.filter((x) => x !== sp);
      if (sp.behall) sp.behall(new Blob(sp.bitar, { type: typ.startsWith('video/mp4') ? 'video/mp4' : 'video/webm' }));
    };
    rec.start(1000);
    aktiva.push(sp);
    window.setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, 15_000);
  };
  return {
    mime: typ?.startsWith('video/mp4') ? 'video/mp4' : 'video/webm',
    pa: (x: boolean) => {
      window.clearInterval(timer);
      if (x && typ) { ny(); timer = window.setInterval(ny, 5_000); }
      else aktiva.forEach((sp) => { if (!sp.behall && sp.rec.state !== 'inactive') sp.rec.stop(); });
    },
    /** Klippet runt rörelsen just nu; levereras när inspelaren är klar. */
    ta: () => new Promise<Blob | null>((res) => {
      const nu = Date.now();
      const kand = aktiva.filter((sp) => !sp.behall);
      const val = kand.find((sp) => nu - sp.start >= 5_000 && nu - sp.start < 10_000) ?? kand.sort((x, y) => x.start - y.start)[0];
      if (!val) { res(null); return; }
      val.behall = res;
    }),
    stop: () => { window.clearInterval(timer); aktiva.forEach((sp) => { sp.behall = null; if (sp.rec.state !== 'inactive') sp.rec.stop(); }); aktiva = []; },
  };
}

async function laddaUppKlipp(blob: Blob | null, mime: string, hh: string, eventId: number) {
  if (!blob?.size) return;
  const vag = `${hh}/${eventId}-${Date.now()}.${mime === 'video/mp4' ? 'mp4' : 'webm'}`;
  const { error } = await sb.storage.from('kameraklipp').upload(vag, blob, { contentType: mime });
  if (!error) await sb.from('camera_events').update({ clip: vag }).eq('id', eventId);
}

/** Sparar rörelsen med bild och klipp i hushållets kamerahändelser och skickar push till de andra. */
async function larmaRorelse(kamera: string, bild: string, buffert: ReturnType<typeof klippbuffert>, onLarm?: () => void) {
  const c = getCloud();
  if (!c.household || !c.user) return;
  const klipp = buffert.ta();
  const { data: ev } = await sb.from('camera_events').insert({ household_id: c.household.id, camera: kamera, image: bild, created_by: c.user.id, kind: 'rorelse' }).select('id').single();
  if (ev?.id) void klipp.then((b) => laddaUppKlipp(b, buffert.mime, c.household!.id, ev.id)).catch(() => {});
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
  const vantande = new Map<string, RTCIceCandidateInit[]>();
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
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) { pc.close(); peers.delete(p.from); vantande.delete(p.from); }
      rapport();
    };
    await pc.setLocalDescription(await pc.createOffer());
    void send('offer', { to: p.from, from: camId, sdp: pc.localDescription!.toJSON() });
  });
  ch.on('broadcast', { event: 'answer' }, async ({ payload }) => {
    const p = payload as Signal;
    const pc = peers.get(p.from);
    if (p.to === camId && p.sdp && pc) {
      await pc.setRemoteDescription(p.sdp);
      // Kandidater som kom före svaret läggs till nu.
      for (const c of vantande.get(p.from) ?? []) await pc.addIceCandidate(c).catch(() => {});
      vantande.delete(p.from);
    }
  });
  ch.on('broadcast', { event: 'ice' }, async ({ payload }) => {
    const p = payload as Signal;
    if (p.to !== camId || !p.ice) return;
    const pc = peers.get(p.from);
    if (pc?.remoteDescription) await pc.addIceCandidate(p.ice).catch(() => {});
    else vantande.set(p.from, [...(vantande.get(p.from) ?? []), p.ice]);
  });
  await new Promise<void>((res, rej) => ch.subscribe((s) => {
    if (s === 'SUBSCRIBED') { void ch.track({ camId, name, since: Date.now() } satisfies KameraInfo); res(); }
    if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') rej(new Error('Kunde inte nå Agir-molnet.'));
  }));

  // Håll skärmen tänd medan telefonen är kamera.
  let lock: { release: () => Promise<void> } | null = null;
  try { lock = await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null; } catch { /* stöds inte */ }

  const buffert = klippbuffert(stream);
  const vakt = rorelsevakt(stream, (bild) => { void larmaRorelse(name, bild, buffert, onLarm); });

  return {
    stream,
    camId,
    viewers: () => peers.size,
    setLarm: (on) => { vakt.setPa(on); buffert.pa(on); },
    setMask: (m) => vakt.setMask(m),
    bild: () => vakt.bild(),
    stop: () => {
      vakt.stop();
      buffert.stop();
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
  // ICE-kandidater som kommer innan uppkopplingen fått kamerans erbjudande sparas och läggs till sedan.
  let ko: RTCIceCandidateInit[] = [];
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
    pc?.close(); pc = null;
    const cfg = await iceConfig();
    if (p.from !== current) return;
    pc = new RTCPeerConnection(cfg);
    pc.ontrack = (e) => cb?.(e.streams[0], 'Live');
    pc.onicecandidate = (e) => { if (e.candidate) void send('ice', { to: p.from, from: me, ice: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc?.connectionState === 'failed') cb?.(null, 'Ingen förbindelse. Prova med båda telefonerna på samma wifi.');
    };
    await pc.setRemoteDescription(p.sdp);
    for (const c of ko) await pc.addIceCandidate(c).catch(() => {});
    ko = [];
    // Gör ljudkanalen tvåvägs, så att "Prata" kan slås på senare utan ny uppkoppling.
    pc.getTransceivers().filter((t) => t.receiver.track.kind === 'audio').forEach((t) => { t.direction = 'sendrecv'; });
    if (minMic) await ljudSandare()?.replaceTrack(minMic.enabled ? minMic : null);
    await pc.setLocalDescription(await pc.createAnswer());
    void send('answer', { to: p.from, from: me, sdp: pc.localDescription!.toJSON() });
  });
  ch.on('broadcast', { event: 'ice' }, async ({ payload }) => {
    const p = payload as Signal;
    if (p.to !== me || !p.ice || p.from !== current) return;
    if (pc?.remoteDescription) await pc.addIceCandidate(p.ice).catch(() => {});
    else ko.push(p.ice);
  });
  await new Promise<void>((res, rej) => ch.subscribe((s) => {
    // Den som tittar anmäler sig också – annars skickar kanalen ingen lista över kameror.
    if (s === 'SUBSCRIBED') { void ch.track({ viewer: me }); res(); }
    if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') rej(new Error('Kunde inte nå Agir-molnet.'));
  }));

  return {
    titta: (camId, onStream) => {
      current = camId; cb = onStream; ko = [];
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
