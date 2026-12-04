/**
 * Vem är hemma, och vilka vanor har hushållet. Telefonen avgör själv om den är hemma (inom 150 m från hemmets punkt)
 * och skickar bara "hemma" eller "borta" – aldrig sin position. Agir lär sig vanor av vad hushållet gjort med enheterna.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import { avstand, HEMMA_RADIE, vanor, type Handling, type Narvaro } from '../agir/smart';
import { allPlacements, getState, lokalHistorik, patchApp, setNarvaro, setVaneForslag } from '../state/store';
import { getCloud, sb } from './index';

const DELA = 'agir.platsdelning';
export const delarPlats = () => { try { return localStorage.getItem(DELA) === '1'; } catch { return false; } };

let hh: string | null = null;
let kanal: RealtimeChannel | null = null;
let rader: { user_id: string; hemma: boolean; updated_at: string }[] = [];
let senast: { hemma: boolean; at: number } | null = null;
let timer: number | undefined;
let vaneTimer: number | undefined;

function publicera() {
  const m = getCloud().members;
  setNarvaro(rader.map((r) => ({ user_id: r.user_id, namn: m.find((x) => x.user_id === r.user_id)?.display_name || 'Någon', hemma: r.hemma, at: Date.parse(r.updated_at) })) as Narvaro[]);
}

function position(): Promise<{ lat: number; lon: number }> {
  return new Promise((res, rej) => {
    if (!('geolocation' in navigator)) { rej(new Error('Telefonen kan inte visa sin plats här.')); return; }
    navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }),
      (e) => rej(new Error(e.code === 1 ? 'Appen fick inte använda platsen. Tillåt plats i telefonens inställningar.' : 'Platsen gick inte att hämta just nu.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}

/** Kollar om telefonen är hemma och säger till hushållet om det ändrats (eller var tionde minut). */
export async function kollaPlats() {
  const hem = getState().hem;
  const u = getCloud().user;
  if (!hh || !hem || !u || !delarPlats()) return;
  const pos = await position();
  const hemma = avstand(pos, hem) <= HEMMA_RADIE;
  if (senast && senast.hemma === hemma && Date.now() - senast.at < 10 * 60000) return;
  senast = { hemma, at: Date.now() };
  await sb.from('member_presence').upsert({ household_id: hh, user_id: u.id, hemma, source: 'app', updated_at: new Date().toISOString() });
}

/** Ägaren står hemma och sätter hemmets punkt. */
export async function sattHemHar() {
  const pos = await position();
  patchApp({ hem: { lat: Math.round(pos.lat * 1e5) / 1e5, lon: Math.round(pos.lon * 1e5) / 1e5 } });
}

export async function slaPaPlatsdelning(on: boolean) {
  try { localStorage.setItem(DELA, on ? '1' : '0'); } catch { /* ingen lagring */ }
  if (on) { senast = null; await kollaPlats(); }
  else if (hh && getCloud().user) await sb.from('member_presence').delete().eq('household_id', hh).eq('user_id', getCloud().user!.id);
}

/** Vanor från hushållets historik (eller telefonens egen utan hushåll). */
async function raknaVanor() {
  let h: Handling[] = lokalHistorik();
  if (hh) {
    const { data } = await sb.from('device_history').select('device_id, on_, value, at').eq('household_id', hh).gte('at', new Date(Date.now() - 14 * 86400000).toISOString()).limit(5000);
    if (data?.length) h = data.map((r) => ({ device_id: r.device_id as string, on: r.on_ as boolean | null, value: r.value as number | null, at: Date.parse(r.at as string) }));
  }
  const s = getState();
  setVaneForslag(vanor(h, allPlacements(s), s.schedules).filter((f) => !s.dismissed.includes(f.key)));
}

const synlig = () => { if (document.visibilityState === 'visible') { void kollaPlats().catch(() => {}); } };

export async function startNarvaro(household: string) {
  stopNarvaro();
  hh = household;
  const { data } = await sb.from('member_presence').select('user_id, hemma, updated_at').eq('household_id', household);
  rader = (data ?? []) as typeof rader;
  publicera();
  kanal = sb.channel(`narvaro-${household}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'member_presence', filter: `household_id=eq.${household}` }, (p) => {
      if (p.eventType === 'DELETE') { const o = p.old as { user_id?: string }; rader = rader.filter((r) => r.user_id !== o.user_id); }
      else { const n = p.new as typeof rader[number]; rader = [...rader.filter((r) => r.user_id !== n.user_id), n]; }
      publicera();
    })
    .subscribe();
  void kollaPlats().catch(() => {});
  timer = window.setInterval(() => { if (document.visibilityState === 'visible') void kollaPlats().catch(() => {}); }, 5 * 60000);
  document.addEventListener('visibilitychange', synlig);
  void raknaVanor();
  vaneTimer = window.setInterval(() => void raknaVanor(), 30 * 60000);
}

export function stopNarvaro() {
  if (kanal) { void sb.removeChannel(kanal); kanal = null; }
  window.clearInterval(timer); window.clearInterval(vaneTimer);
  document.removeEventListener('visibilitychange', synlig);
  hh = null; rader = []; setNarvaro([]);
}

/** Utan hushåll: vanor från telefonens egen historik. */
export const raknaLokalaVanor = () => void raknaVanor();
