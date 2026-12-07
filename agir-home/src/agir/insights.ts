import { roomById } from '../home/model';
import { HOME_SCENES } from '../home/scenes';
import { allPlacements, applyScene, logEvent, setDevice, setForslagKalla, type AppState } from '../state/store';
import { cheapestWindow, fmtNum, fmtTemp, indoorTemp, lightsOn, openWindows, priceNow, totalPower } from '../state/derived';

export type Context = 'hem' | 'kontroller' | 'ljus' | 'klimat' | 'energi' | 'sakerhet';

export interface Insight {
  id: string;
  text: string;
  action?: { label: string; run: () => void };
  /** Brådskande (läcka, olåst dörr): går inte att skjuta upp. */
  urgent?: boolean;
}

const cheapestHours = () => cheapestWindow();
const ore = (kr: number) => Math.round(kr * 100) + ' öre';

/**
 * Agir tittar på hemmet just nu och väljer det viktigaste att säga.
 * Varningar först, sedan förslag som sparar pengar eller klick, sist en lugn rapport.
 */
export function insightFor(s: AppState, ctx: Context): Insight {
  const lista = allaInsikter(s, ctx);
  if (lista.length) return lista[0];
  return lugnRapport(s, ctx);
}

/** Allt Agir vill säga just nu i det här sammanhanget, viktigast först. Tom lista när allt är lugnt. */
export function allaInsikter(s: AppState, ctx: Context): Insight[] {
  const P = allPlacements(s);
  const d = s.devices;
  const hour = new Date().getHours();
  const out: (Insight & { prio: number; ctx?: Context[] })[] = [];

  for (const p of P.filter((x) => x.kind === 'leak' && d[x.id]?.alert)) {
    out.push({ id: 'lacka-' + p.id, prio: 100, text: `Vatten upptäckt i ${roomById(p.room)?.def}. Stäng vattnet direkt?`,
      action: { label: 'Stäng vattnet', run: () => setDevice(p.id, { on: false }) } });
  }

  const lock = P.find((x) => x.kind === 'lock');
  if (lock && d[lock.id] && !d[lock.id].on) {
    out.push({ id: 'olast', prio: 90, text: 'Ytterdörren är olåst. Jag låser den automatiskt om två minuter.',
      action: { label: 'Lås nu', run: () => setDevice(lock.id, { on: true }) } });
  }

  for (const w of openWindows(s)) {
    const heat = P.find((x) => x.kind === 'heat' && x.room === w.room);
    const rn = roomById(w.room)?.def;
    if (heat && d[heat.id]?.on && d[heat.id].mode !== 'off') {
      out.push({ id: 'fonster-' + w.id, prio: 80, ctx: ['hem', 'kontroller', 'klimat', 'sakerhet'],
        text: `Fönstret i ${rn} står öppet och golvvärmen går. Ska jag pausa den tills fönstret stängs?`,
        action: { label: 'Pausa värmen', run: () => { setDevice(heat.id, { mode: 'off', on: false }); logEvent('klim', `Värmen pausad i ${rn}`, 'Fönstret är öppet.', true); } } });
    } else {
      out.push({ id: 'fonster-info-' + w.id, prio: 30, ctx: ['klimat', 'sakerhet'],
        text: `Fönstret i ${rn} står öppet. Golvvärmen där är pausad tills det stängs.` });
    }
  }

  const charger = P.find((x) => x.kind === 'charger');
  const price = priceNow();
  if (charger && d[charger.id]?.mode === 'now' && price > 0.9) {
    const c = cheapestHours();
    out.push({ id: 'dyrladd', prio: 70, ctx: ['hem', 'energi'],
      text: `Elen kostar ${fmtNum(price, 2)} kr just nu. Laddar jag i stället ${c.when} ${c.label} sparar ni ungefär ${Math.round((price - c.price) * 30)} kr.`,
      action: { label: 'Ladda smart', run: () => setDevice(charger.id, { mode: 'smart' }) } });
  }

  // Saker som står på i onödan: kaffebryggaren, fläkten, utebelysningen mitt på dagen.
  for (const p of P.filter((x) => (x.kind === 'plug' && x.variant !== 'dim') || x.kind === 'relay')) {
    const st = d[p.id];
    if (!st?.on || st.timerUntil) continue;
    const mins = st.changedAt ? (Date.now() - st.changedAt) / 60000 : 0;
    const name = p.name.toLowerCase();
    if (p.kind === 'plug' && mins > 40) {
      out.push({ id: 'plugg-' + p.id + '-' + Math.floor((st.changedAt ?? 0) / 1e6), prio: 65, ctx: ['hem', 'energi', 'kontroller', 'ljus'],
        text: `${p.name} har stått på i ${Math.round(mins)} minuter. Ska jag stänga av den?`,
        action: { label: 'Stäng av', run: () => setDevice(p.id, { on: false }) } });
    } else if (name.includes('fläkt') && mins > 30) {
      const mo = P.find((x) => x.kind === 'motion' && x.room === p.room);
      const quiet = !mo || !d[mo.id]?.lastMotion || Date.now() - d[mo.id].lastMotion! > 20 * 60000;
      if (quiet) out.push({ id: 'flakt-' + p.id, prio: 40, ctx: ['hem', 'energi', 'kontroller'],
        text: `Fläkten ${roomById(p.room)?.def === 'toaletten' ? 'på toaletten' : 'i ' + roomById(p.room)?.def} har gått i ${Math.round(mins)} min. Ska jag stänga av den om 10 minuter?`,
        action: { label: 'Av om 10 min', run: () => setDevice(p.id, { timerUntil: Date.now() + 10 * 60000 }) } });
    } else if (name.includes('ute') && hour >= 9 && hour < 15) {
      out.push({ id: 'ute-' + p.id, prio: 35, ctx: ['hem', 'energi', 'ljus'],
        text: 'Utebelysningen är tänd mitt på dagen. Ska jag släcka den och tända igen vid solnedgången?',
        action: { label: 'Släck', run: () => setDevice(p.id, { on: false }) } });
    }
  }

  const lit = lightsOn(s);
  if ((hour >= 23 || hour < 5) && lit.length >= 3 && s.scene !== 'natt') {
    const natt = HOME_SCENES.find((x) => x.id === 'natt')!;
    out.push({ id: 'sent', prio: 60, ctx: ['hem', 'ljus', 'kontroller'],
      text: `Klockan är mycket och ${lit.length} lampor lyser fortfarande. Ska jag köra Godnatt?`,
      action: { label: 'Godnatt', run: () => applyScene(natt) } });
  }

  if (s.scene === 'borta' && lit.length > 0 && ctx !== 'sakerhet') {
    out.push({ id: 'borta-ljus', prio: 50, text: `Ni är borta men ${lit.length === 1 ? 'en lampa lyser' : lit.length + ' lampor lyser'}. Släcka?`,
      action: { label: 'Släck allt', run: () => lit.forEach((l) => setDevice(l.id, { on: false })) } });
  }

  const now = Date.now();
  return out.filter((i) => i.prio >= 90 || (!s.dismissed.includes(i.id) && !((s.snooze?.[i.id] ?? 0) > now))).filter((i) => !i.ctx || i.ctx.includes(ctx)).sort((a, b) => b.prio - a.prio)
    .map(({ prio, ctx: _c, ...i }) => ({ ...i, urgent: prio >= 90 }));
}

/** Inget att åtgärda: en lugn, sann sammanfattning – aldrig påhittad historik. */
export function lugnRapport(s: AppState, ctx: Context): Insight {
  const P = allPlacements(s);
  const d = s.devices;
  const lock = P.find((x) => x.kind === 'lock');
  const charger = P.find((x) => x.kind === 'charger');
  const c = cheapestHours();
  const lockOk = !lock || s.devices[lock.id]?.on;
  const litNow = lightsOn(s);
  const litRooms = [...new Set(litNow.map((p) => roomById(p.room)?.def ?? ''))];
  const list = (a: string[]) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} och ${a[a.length - 1]}`);
  const godnatt = s.automations.find((a) => a.id === 'a1' && a.on);
  switch (ctx) {
    case 'ljus':
      return { id: 'ljus', text: litNow.length ? `Det lyser i ${list(litRooms)}. Säg "gör det mysigt" så dämpar jag.` : 'Allt ljus är släckt.' };
    case 'klimat':
      return { id: 'klimat', text: `${fmtTemp(indoorTemp(s))} inne. Golvvärmen går helst ${c.when} ${c.label}, när elen kostar ${ore(c.price)}.` };
    case 'energi':
      if (charger && d[charger.id]?.on && d[charger.id].mode === 'smart') return { id: 'energi', text: `Bilen laddas ${c.when} ${c.label} när elen kostar ${ore(c.price)}. Huset drar ${fmtNum(Math.round(totalPower(s) * 10) / 10)} kW just nu.` };
      return { id: 'energi', text: `Huset drar ${fmtNum(Math.round(totalPower(s) * 10) / 10)} kW just nu. Elen är billigast ${c.when} ${c.label}, då lägger jag golvvärmen.` };
    case 'sakerhet':
      if (s.alarm === 'full') return { id: 'larm-full', text: 'Fullt larm är på. Rörelse i huset larmar direkt till dig.' };
      if (s.alarm === 'perimeter') return { id: 'larm-skal', text: 'Skalskyddet är på. Dörrar och fönster larmar, ni kan röra er fritt inne.' };
      return { id: 'sak', text: `Ytterdörren är ${lockOk ? 'låst' : 'olåst'}, alla fönster är stängda och inga läckor.` };
    default:
      if (s.scene === 'borta') return { id: 'borta', text: 'Huset är låst och larmat, och allt ljus är släckt.' };
      if (s.scene === 'natt') return { id: 'natt', text: 'God natt. Allt är låst och entrén lyser svagt om någon går upp.' };
      return { id: 'lugnt', text: `Allt är lugnt. ${lockOk ? 'Dörren är låst' : 'Dörren är olåst'}${litNow.length ? `, det lyser i ${list(litRooms)}` : ', allt är släckt'}${godnatt ? ' och Godnatt körs kl 23' : ''}.` };
  }
}

/** Kort statusrad i Agir-kortet. */
export function summaryLine(s: AppState, ctx: Context) {
  const lock = allPlacements(s).find((p) => p.kind === 'lock');
  const locked = lock ? s.devices[lock.id]?.on : true;
  const win = openWindows(s).length;
  const lit = lightsOn(s).length;
  const winTxt = win ? ` · ${win} fönster öppet` : '';
  const lampor = (n: number) => `${n} ${n === 1 ? 'lampa' : 'lampor'}`;
  if (ctx === 'ljus') return `${lampor(lit)} ${lit === 1 ? 'tänd' : 'tända'}`;
  if (ctx === 'klimat') {
    const heat = allPlacements(s).filter((p) => p.kind === 'heat' && s.devices[p.id]?.on && s.devices[p.id].mode !== 'off').length;
    const t = allPlacements(s).filter((p) => p.kind === 'heat').map((p) => s.devices[p.id]?.reading ?? 21);
    return `${fmtTemp(t.reduce((a, b) => a + b, 0) / Math.max(1, t.length))} inne · ${heat} golvvärmekretsar på`;
  }
  if (ctx === 'energi') return `${fmtNum(Math.round(totalPower(s) * 10) / 10)} kW just nu`;
  if (ctx === 'sakerhet') return `${s.alarm === 'off' ? 'Avlarmat' : s.alarm === 'perimeter' ? 'Skalskydd' : 'Fullt larm'} · ${locked ? 'låst' : 'olåst'}${winTxt}`;
  return `${lampor(lit)} · ${locked ? 'låst' : 'olåst'}${winTxt}`;
}

// Kvällens förslag som notis (Inställningar → Förslag från Agir).
setForslagKalla((s) => insightFor(s, 'hem'));
