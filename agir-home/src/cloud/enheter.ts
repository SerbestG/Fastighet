/**
 * Realtid för hela hushållet: varje enhets läge ligger i molnet (device_state) och syns i alla telefoner inom en sekund –
 * oavsett om ändringen gjordes i appen, med knappen på väggen, av en automation eller av Agir Hub.
 *
 * Riktiga enheter (Home Assistant) som den här telefonen inte når själv styrs med kommandon (device_commands)
 * som den som kör hushållet utför: Agir Hub, eller telefonen med Home Assistant.
 *
 * Release 1: telefonen skriver aldrig direkt i tabellerna. Allt går via serverns funktioner, som kontrollerar
 * medlemskap, roll, behörighet, enhet, kanal och (för upplåsning och avlarmning) en engångsbekräftelse:
 *   command_device · request_confirmation · set_alarm_mode · report_device_state · claim/complete_device_command
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { AlarmMode, DeviceState } from '../devices/types';
import {
  aktuellKanal, applyRemoteDevice, begaranKommando, getMe, getState, hubLever, isDemoDevice, runsHere, serverNej, setEnhetSink, setGrind,
  setHistorikSink, setKommandoSink, slappBegaran, utforGodkant, type Grind, type GrindSvar, type Kanal, type MolnLage,
} from '../state/store';
import { CLIENT, sb } from './index';

let hh: string | null = null;
let kanal: RealtimeChannel | null = null;
const skickat = new Map<string, string>();
const vantar = new Map<string, { st: DeviceState; t: number }>();
let flushTimer: number | undefined;
let historik: { device_id: string; on_: boolean | null; value: number | null }[] = [];
let historikTimer: number | undefined;

/** Raden i device_state med det som säger hur säkert läget är. */
const KOLUMNER = 'device_id, state, client, confirmed, source, online, requested, requested_at, updated_at, last_command_id, last_error';
type Rad = {
  device_id: string; state: DeviceState; client?: string | null; confirmed?: boolean | null; source?: string | null; online?: boolean | null;
  requested?: Partial<DeviceState> | null; requested_at?: string | null; updated_at?: string | null; last_command_id?: number | null; last_error?: string | null;
};
const ms = (t?: string | null) => (t ? Date.parse(t) || 0 : 0);
/** Radens ålder: senaste av när läget skrevs och när något begärdes. En äldre rad får aldrig skriva över en nyare. */
const meta = (r: Rad): MolnLage => ({
  confirmed: !!r.confirmed, source: r.source ?? 'legacy', online: r.online ?? null, requested: r.requested ?? null,
  requestedAt: ms(r.requested_at), version: Math.max(ms(r.updated_at), ms(r.requested_at)), lastError: r.last_error ?? null, lastCommandId: r.last_command_id ?? null,
});
const utanTid = (st: DeviceState) => JSON.stringify(st, (k, v) => (k === 'changedAt' ? undefined : v));
/** Visa en rad från molnet. Riktiga enheter som telefonen ser själv har redan det färskaste läget – för dem bara metadata. */
function visa(r: Rad, egen = false) {
  const harLage = !!r.state && Object.keys(r.state).length > 0;
  const nytt = harLage && !egen && isDemoDevice(r.device_id) ? r.state : null;
  if (applyRemoteDevice(r.device_id, nytt, meta(r)) && harLage) skickat.set(r.device_id, utanTid(r.state));
}

/** Bara det som beskriver enheten – inte telefonens egna tidtagningar. */
function rent(st: DeviceState) {
  const { timerUntil: _t, ...rest } = st;
  void _t;
  return rest;
}

async function flush() {
  flushTimer = undefined;
  if (!hh || !vantar.size) return;
  const rader = [...vantar.entries()].map(([device_id, { st }]) => ({ device_id, state: rent(st) }));
  vantar.clear();
  const { data, error } = await sb.rpc('report_device_state', { p_household: hh, p_rows: rader, p_client: CLIENT });
  if (error) { console.warn('Realtid:', error.message); return; }
  // Servern tog inte emot en ändring (t.ex. saknad behörighet): visa det läge som gäller i hushållet i stället.
  const nej = ((data as { rejected?: { device_id: string }[] } | null)?.rejected ?? []).map((r) => r.device_id);
  if (nej.length) await hamta(nej);
}

/** Hämtar hushållets läge för några enheter och visar det (för låtsasenheter och sådana telefonen inte når). */
async function hamta(ids: string[]) {
  if (!hh) return;
  const { data } = await sb.from('device_state').select(KOLUMNER).eq('household_id', hh).in('device_id', ids);
  // Svaret kan komma efter en nyare realtidsändring: visa() hoppar då över den äldre raden.
  for (const r of (data ?? []) as Rad[]) visa(r);
}

/** En enhet ändrades i den här telefonen: skicka till hushållet (samlat, högst var 250:e ms per enhet). */
function sink(id: string, st: DeviceState) {
  if (!hh) return;
  // Riktiga enheter rapporteras bara av telefonen som kör hushållet och själv ser enheten i Home Assistant (en vuxen
  // eller ägaren), och inte alls när hubben kör – den är källan då. En telefon som inte når enheten rapporterar aldrig.
  if (id in getState().haMap) {
    const roll = getMe()?.role;
    if (isDemoDevice(id) || !runsHere() || hubLever() || (roll && roll !== 'agare' && roll !== 'vuxen')) return;
  }
  const j = JSON.stringify(rent(st), (k, v) => (k === 'changedAt' ? undefined : v));
  if (skickat.get(id) === j) return;
  skickat.set(id, j);
  vantar.set(id, { st, t: Date.now() });
  if (!flushTimer) flushTimer = window.setTimeout(() => void flush(), 250);
}

/** Unik nyckel per kommando: skickas samma begäran två gånger (dåligt nät) gör servern det bara en gång. */
const nyckel = () => `${CLIENT.slice(0, 24)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
/** Närvaro-automationen räknas som automation för enheter; bara larmet har en egen närvarokanal. */
const enhetsKanal = (k: Kanal) => (k === 'presence' ? 'automation' : k);
type RpcSvar = { ok?: boolean; error?: string; reason?: string; status?: string; command_id?: number; confirmation_id?: string; patch?: Partial<DeviceState> } | null;
const svar = (d: RpcSvar, fel: unknown): GrindSvar =>
  fel || !d ? { ok: false, fel: 'offline', orsak: 'offline' } : { ok: !!d.ok, fel: d.error?.toLowerCase(), orsak: d.reason, status: d.status, kommandoId: d.command_id };

/** Riktig enhet i hushållet som den här telefonen inte når: skicka ett kommando i stället. */
function kommando(id: string, patch: Partial<DeviceState>) {
  if (!hh || !(id in getState().haMap) || !isDemoDevice(id)) return false;
  const { timerUntil: _t, ...p } = patch;
  void _t;
  if (!Object.keys(p).length) return true;
  const kanal = enhetsKanal(aktuellKanal());
  void sb.rpc('command_device', { p_household: hh, p_device: id, p_patch: p, p_idempotency_key: nyckel(), p_channel: kanal, p_client: CLIENT })
    .then(({ data, error }) => {
      const s = svar(data as RpcSvar, error);
      if (!s.ok) { slappBegaran(id); serverNej(s); void hamta([id]); return; }
      begaranKommando(id, s.kommandoId);
    });
  return true;
}

/** Servern som grind för det kritiska (store.ts anropar den för upplåsning och larm). */
const grind: Grind = {
  async kritiskt(id, patch, kanal, lokalt) {
    if (!hh) return { ok: false, orsak: 'not_member' };
    const p = rent(patch as DeviceState);
    const k = enhetsKanal(kanal);
    const c = await sb.rpc('request_confirmation', { p_household: hh, p_device: id, p_patch: p, p_channel: k });
    const cd = c.data as RpcSvar;
    if ((c.error || !cd?.ok) && cd?.error !== 'CONFIRMATION_NOT_NEEDED') return svar(cd, c.error);
    const r = await sb.rpc('command_device', {
      p_household: hh, p_device: id, p_patch: p, p_idempotency_key: nyckel(), p_channel: k,
      p_confirmation: cd?.confirmation_id ?? null, p_client: CLIENT,
    });
    const s = svar(r.data as RpcSvar, r.error);
    // Telefonen når låset själv: ta kommandot, så att inte hubben också utför det.
    if (s.ok && lokalt && s.status === 'queued' && s.kommandoId) {
      const t = await sb.rpc('claim_device_command', { p_household: hh, p_command_id: s.kommandoId });
      s.utforHar = !t.error && !!(t.data as RpcSvar)?.ok;
    }
    return s;
  },
  async larm(mode: AlarmMode, kanal, bekrafta) {
    if (!hh) return { ok: false, orsak: 'not_member' };
    let bekraftelse: string | null = null;
    if (bekrafta) {
      const c = await sb.rpc('request_confirmation', { p_household: hh, p_device: 'alarm', p_patch: { mode }, p_channel: kanal });
      const cd = c.data as RpcSvar;
      if ((c.error || !cd?.ok) && cd?.error !== 'CONFIRMATION_NOT_NEEDED') return svar(cd, c.error);
      bekraftelse = cd?.confirmation_id ?? null;
    }
    const r = await sb.rpc('set_alarm_mode', {
      p_household: hh, p_mode: mode, p_idempotency_key: nyckel(), p_channel: kanal, p_confirmation: bekraftelse, p_client: CLIENT,
    });
    return svar(r.data as RpcSvar, r.error);
  },
  uppdatera: hamta,
  klar(kommandoId, ok, fel) {
    if (!hh) return;
    void sb.rpc('complete_device_command', { p_household: hh, p_command_id: kommandoId, p_ok: ok, p_error: fel ?? null });
  },
};

function historikSink(id: string, patch: Partial<DeviceState>) {
  if (!hh || (patch.on === undefined && patch.value === undefined)) return;
  historik.push({ device_id: id, on_: patch.on ?? null, value: patch.value ?? null });
  if (!historikTimer) historikTimer = window.setTimeout(async () => {
    historikTimer = undefined;
    const rader = historik.splice(0).map((r) => ({ ...r, household_id: hh! }));
    if (rader.length) await sb.from('device_history').insert(rader);
  }, 4000);
}

/** Den som kör hushållet och når enheten tar ett godkänt kommando, utför det och rapporterar hur det gick. */
async function utfor(rad: { id: number; device_id: string; status?: string; authorized_at?: string | null }) {
  if (!hh || rad.status !== 'queued' || !rad.authorized_at || isDemoDevice(rad.device_id) || !runsHere()) return;
  // Servern kontrollerar igen att den som skickade kommandot fortfarande får (medlemskap kan ha gått ut).
  const { data } = await sb.rpc('claim_device_command', { p_household: hh, p_command_id: rad.id });
  const d = data as RpcSvar;
  if (!d?.ok || !d.patch) return; // någon annan hann före, eller kommandot gäller inte längre
  utforGodkant(rad.device_id, d.patch, rad.id);
}

export async function startEnheter(household: string) {
  stopEnheter();
  // Vänta tills telefonens egna enheter har startat, annars skriver de över det som kom från molnet.
  for (let i = 0; i < 100 && !getState().ready; i++) await new Promise((r) => setTimeout(r, 100));
  hh = household;
  const { data } = await sb.from('device_state').select(KOLUMNER).eq('household_id', household);
  const finns = new Set<string>();
  for (const r of (data ?? []) as Rad[]) {
    if (r.state && Object.keys(r.state).length) finns.add(r.device_id); // annars bara begärt, inget läge från enheten än
    // Riktiga enheter som den här telefonen ser själv har det färskaste läget – resten tas från molnet.
    visa(r);
  }
  const s = getState();
  for (const [id, st] of Object.entries(s.devices)) if (!finns.has(id) || !isDemoDevice(id)) sink(id, st);
  setEnhetSink(sink);
  setKommandoSink(kommando);
  setHistorikSink(historikSink);
  setGrind(grind);
  kanal = sb.channel(`enheter-${household}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'device_state', filter: `household_id=eq.${household}` }, (p) => {
      const r = p.new as Rad;
      if (!r?.device_id) return;
      // Vår egen ändring som kommer tillbaka: bara metadata. En riktig enhet som telefonen själv ser uppdateras redan från Home Assistant.
      visa(r, r.client === CLIENT);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'device_commands', filter: `household_id=eq.${household}` }, (p) => void utfor(p.new as never))
    .subscribe();
  // Kommandon som kom medan ingen körde.
  const { data: kv } = await sb.from('device_commands').select('id, device_id, status, authorized_at').eq('household_id', household).eq('status', 'queued').gte('created_at', new Date(Date.now() - 10 * 60000).toISOString());
  for (const r of kv ?? []) void utfor(r as never);
}

export function stopEnheter() {
  if (kanal) { void sb.removeChannel(kanal); kanal = null; }
  setEnhetSink(null); setKommandoSink(null); setHistorikSink(null); setGrind(null);
  hh = null; skickat.clear(); vantar.clear();
}
