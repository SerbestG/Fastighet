/**
 * Realtid för hela hushållet: varje enhets läge ligger i molnet (device_state) och syns i alla telefoner inom en sekund –
 * oavsett om ändringen gjordes i appen, med knappen på väggen, av en automation eller av Agir Hub.
 *
 * Riktiga enheter (Home Assistant) som den här telefonen inte når själv styrs med kommandon (device_commands)
 * som den som kör hushållet utför: Agir Hub, eller telefonen med Home Assistant.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { DeviceState } from '../devices/types';
import { applyRemoteDevice, getState, isDemoDevice, runsHere, setDevice, setEnhetSink, setHistorikSink, setKommandoSink, asSystem } from '../state/store';
import { CLIENT, sb } from './index';

let hh: string | null = null;
let kanal: RealtimeChannel | null = null;
const skickat = new Map<string, string>();
const vantar = new Map<string, { st: DeviceState; t: number }>();
let flushTimer: number | undefined;
let historik: { device_id: string; on_: boolean | null; value: number | null }[] = [];
let historikTimer: number | undefined;

/** Bara det som beskriver enheten – inte telefonens egna tidtagningar. */
function rent(st: DeviceState) {
  const { timerUntil: _t, ...rest } = st;
  void _t;
  return rest;
}

async function flush() {
  flushTimer = undefined;
  if (!hh || !vantar.size) return;
  const rader = [...vantar.entries()].map(([device_id, { st }]) => ({ household_id: hh!, device_id, state: rent(st), updated_at: new Date().toISOString(), client: CLIENT }));
  vantar.clear();
  const { error } = await sb.from('device_state').upsert(rader);
  if (error) console.warn('Realtid:', error.message);
}

/** En enhet ändrades i den här telefonen: skicka till hushållet (samlat, högst var 250:e ms per enhet). */
function sink(id: string, st: DeviceState) {
  if (!hh) return;
  const j = JSON.stringify(rent(st), (k, v) => (k === 'changedAt' ? undefined : v));
  if (skickat.get(id) === j) return;
  skickat.set(id, j);
  vantar.set(id, { st, t: Date.now() });
  if (!flushTimer) flushTimer = window.setTimeout(() => void flush(), 250);
}

/** Riktig enhet i hushållet som den här telefonen inte når: skicka ett kommando i stället. */
function kommando(id: string, patch: Partial<DeviceState>) {
  if (!hh || !(id in getState().haMap) || !isDemoDevice(id)) return false;
  const { timerUntil: _t, ...p } = patch;
  void _t;
  if (!Object.keys(p).length) return true;
  void sb.from('device_commands').insert({ household_id: hh, device_id: id, patch: p, client: CLIENT }).then(({ error }) => { if (error) console.warn('Kommando:', error.message); });
  return true;
}

function historikSink(id: string, patch: Partial<DeviceState>) {
  if (!hh || (patch.on === undefined && patch.value === undefined)) return;
  historik.push({ device_id: id, on_: patch.on ?? null, value: patch.value ?? null });
  if (!historikTimer) historikTimer = window.setTimeout(async () => {
    historikTimer = undefined;
    const rader = historik.splice(0).map((r) => ({ ...r, household_id: hh! }));
    if (rader.length) await sb.from('device_history').insert(rader);
  }, 4000);
}

/** Den som kör hushållet och når enheten utför kommandot och markerar det klart. */
async function utfor(rad: { id: number; device_id: string; patch: Partial<DeviceState>; done_at: string | null }) {
  if (rad.done_at || isDemoDevice(rad.device_id) || !runsHere()) return;
  const { data } = await sb.from('device_commands').update({ done_at: new Date().toISOString() }).eq('id', rad.id).is('done_at', null).select('id');
  if (!data?.length) return; // någon annan hann före
  asSystem(() => setDevice(rad.device_id, rad.patch, true));
}

export async function startEnheter(household: string) {
  stopEnheter();
  // Vänta tills telefonens egna enheter har startat, annars skriver de över det som kom från molnet.
  for (let i = 0; i < 100 && !getState().ready; i++) await new Promise((r) => setTimeout(r, 100));
  hh = household;
  const { data } = await sb.from('device_state').select('device_id, state').eq('household_id', household);
  const finns = new Set<string>();
  for (const r of (data ?? []) as { device_id: string; state: DeviceState }[]) {
    finns.add(r.device_id);
    skickat.set(r.device_id, JSON.stringify(r.state, (k, v) => (k === 'changedAt' ? undefined : v)));
    // Riktiga enheter som den här telefonen ser själv har det färskaste läget – resten tas från molnet.
    if (isDemoDevice(r.device_id)) applyRemoteDevice(r.device_id, r.state);
  }
  const s = getState();
  for (const [id, st] of Object.entries(s.devices)) if (!finns.has(id) || !isDemoDevice(id)) sink(id, st);
  setEnhetSink(sink);
  setKommandoSink(kommando);
  setHistorikSink(historikSink);
  kanal = sb.channel(`enheter-${household}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'device_state', filter: `household_id=eq.${household}` }, (p) => {
      const r = p.new as { device_id?: string; state?: DeviceState; client?: string };
      if (!r?.device_id || !r.state || r.client === CLIENT) return;
      skickat.set(r.device_id, JSON.stringify(r.state, (k, v) => (k === 'changedAt' ? undefined : v)));
      // En riktig enhet som telefonen själv ser uppdateras redan från Home Assistant.
      if (isDemoDevice(r.device_id)) applyRemoteDevice(r.device_id, r.state);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'device_commands', filter: `household_id=eq.${household}` }, (p) => void utfor(p.new as never))
    .subscribe();
  // Kommandon som kom medan ingen körde.
  const { data: kv } = await sb.from('device_commands').select('id, device_id, patch, done_at').eq('household_id', household).is('done_at', null).gte('created_at', new Date(Date.now() - 10 * 60000).toISOString());
  for (const r of kv ?? []) void utfor(r as never);
}

export function stopEnheter() {
  if (kanal) { void sb.removeChannel(kanal); kanal = null; }
  setEnhetSink(null); setKommandoSink(null); setHistorikSink(null);
  hh = null; skickat.clear(); vantar.clear();
}
