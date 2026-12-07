import type { DeviceState } from '../devices/types';
import { dela } from './dela';
import { isLightLike, ROOMS } from '../home/model';
import { HOME_SCENES } from '../home/scenes';
import { allPlacements, taNekad, applyScene, getState, lasLage, logEvent, medKanal, riktigtLas, sceneById, serverStyr, setAlarm, setDevice, setMany, upsertSchedule } from '../state/store';
import { cheapestWindow, priceHours, fmtNum, fmtTemp, indoorTemp, kwhToday, lightsOn, openWindows, priceNow, totalPower } from '../state/derived';

/** confirm: åtgärden är inte gjord än – den görs först när användaren bekräftar (lås upp, larma av). */
export interface Reply { title: string; detail: string; confirm?: { label: string; run: () => Reply } }

const ROOM_WORDS: [string, string][] = [
  ['vardagsrum', 'kok'], ['kök', 'kok'], ['matbord', 'kok'], ['hall', 'entre'], ['entré', 'entre'], ['dörr', 'entre'],
  ['sovrum', 'sov'], ['badrum', 'bad'], ['toa', 'bad'], ['wc', 'bad'], ['dusch', 'bad'],
  ['altan', 'altan'], ['ute', 'altan'], ['terass', 'altan'], ['trädgård', 'altan'],
];

function findRooms(t: string) {
  return ROOM_WORDS.filter(([w]) => t.includes(w)).map(([, id]) => id).filter((v, i, a) => a.indexOf(v) === i);
}
const roomName = (id: string) => ROOMS.find((r) => r.id === id)?.def ?? id;
const num = (t: string) => { const m = t.match(/(\d+(?:[.,]\d)?)/); return m ? Number(m[1].replace(',', '.')) : null; };
const scene = (id: string) => sceneById(id) ?? HOME_SCENES.find((s) => s.id === id)!;

/**
 * Tolkar vanlig svenska och utför det direkt. Körs helt i telefonen –
 * senare kan samma gränssnitt prata med en språkmodell i Agir Hub.
 */
export function handle(input: string): Reply {
  // Allt Agir gör räknas som kanalen 'ai' hos servern: samma behörigheter som personen, och upplåsning/avlarmning
  // kräver en egen bekräftelse.
  return medKanal('ai', () => handleAi(input));
}

function handleAi(input: string): Reply {
  const delar = dela(input);
  if (delar.length > 1) {
    // Flera kommandon i en mening: "tänd i köket och lås dörren". Varje del körs för sig; en del som
    // kräver bekräftelse väntar, resten görs direkt.
    const svar = delar.map(ett);
    const vantar = svar.find((r) => r.confirm);
    const gjort = svar.filter((r) => !r.confirm);
    return {
      title: gjort.map((r) => r.title).join(' ') || vantar!.title,
      detail: [...gjort.map((r) => r.detail).filter(Boolean), vantar ? vantar.title + ' ' + vantar.detail : ''].filter(Boolean).join(' '),
      ...(vantar?.confirm ? { confirm: vantar.confirm } : {}),
    };
  }
  return ett(input);
}

/** Svarar alltid sant: blev något nekat av behörigheterna säger Agir det, och ett fel ger ett svar i stället för tystnad. */
function ett(input: string): Reply {
  taNekad();
  try {
    const r = tolka(input);
    const nekad = taNekad();
    return nekad ? { title: 'Det får du inte göra.', detail: nekad } : r;
  } catch (e) {
    console.warn('Agir:', e);
    return { title: 'Något gick fel.', detail: 'Försök säga det på ett annat sätt.' };
  }
}

/** Kör en bekräftad åtgärd med samma behörighetskontroll som allt annat. */
const bekrafta = (label: string, run: () => Reply) => ({ label, run: () => medKanal('ai', () => { taNekad(); const r = run(); const n = taNekad(); return n ? { title: 'Det får du inte göra.', detail: n } : r; }, true) });

function tolka(input: string): Reply {
  const t = input.toLowerCase().trim().replace(/[!?.]/g, '');
  const s = getState();
  const P = allPlacements(s);
  const rooms = findRooms(t);
  // Ljus = lampor, LED-lister och reläer som styr belysning (utebelysningen på altanen).
  const isLight = (p: (typeof P)[number]) => isLightLike(p) || (p.kind === 'relay' && /belysning|lampa|ljus/i.test(p.name));
  const inRooms = (kind: string) => P.filter((p) => (kind === 'light' ? isLight(p) : p.kind === kind) && (rooms.length === 0 || rooms.includes(p.room)));

  // Enheter som nämns vid namn: "stäng av fläkten", "sätt på kaffebryggaren", "tänd ledlisten".
  const named = P.filter((p) => ['relay', 'plug', 'strip'].includes(p.kind)).find((p) => {
    const n = p.name.toLowerCase().replace(/[^a-zåäö]/g, '');
    const stem = n.split(/säng|dörren/)[0];
    return t.replace(/[^a-zåäö ]/g, '').replace(/ /g, '').includes(stem.slice(0, Math.max(4, stem.length - 2)));
  });
  if (named) {
    const off = /stäng|släck|av\b|stoppa/.test(t);
    const m = t.match(/(\d+)\s*(min|tim)/);
    const mins = m ? Number(m[1]) * (m[2] === 'tim' ? 60 : 1) : 0;
    const timerUntil = !off && mins ? Date.now() + mins * 60000 : undefined;
    setDevice(named.id, off ? { on: false } : { on: true, ...(timerUntil ? { timerUntil } : {}) });
    // Bestämd form: fläkten, kaffebryggaren, golvlampan, LED-listen.
    const def = named.name.includes(' ') ? named.name : /[ae]$/.test(named.name) ? named.name + 'n' : named.name + 'en';
    const nm = def.toLowerCase();
    return { title: off ? `${def} är avstängd.` : `${def} är på.`, detail: timerUntil ? `Jag stänger av ${nm} om ${mins} min.` : off ? '' : `Säg "stäng av ${nm} om 30 min" så sätter jag en timer.` };
  }

  // "väck mig 06:15", "väck mig kl 7 i morgon", "stäng av väckningen"
  if (/väck|väckning|alarmklocka/.test(t)) {
    const w = s.schedules.find((x) => x.id === 'sch-vakna') ?? s.schedules.find((x) => x.fade);
    if (/stäng av|ingen|sluta|inte/.test(t)) {
      if (w) upsertSchedule({ ...w, on: false });
      return { title: 'Väckningen är avstängd.', detail: 'Säg "väck mig 06:30" när du vill ha den igen.' };
    }
    const m = t.match(/(\d{1,2})(?:[.:](\d{2})|\s+och\s+(\d{2}))?/);
    if (!m) return { title: w?.on ? `Väckning ${w.start.slice(5)}.` : 'Ingen väckning är på.', detail: 'Säg t.ex. "väck mig 06:15".' };
    const hh = String(Math.min(23, Number(m[1]))).padStart(2, '0'), mm = String(Math.min(59, Number(m[2] ?? m[3] ?? 0))).padStart(2, '0');
    const fade = w?.fade ?? 20;
    const lamp = allPlacements(s).find((p) => p.room === 'sov' && isLightLike(p));
    const tomorrow = new Date(Date.now() + 86400000).getDay();
    const base = w ?? { id: 'sch-vakna', name: 'Mjukt uppvaknande', on: true, targets: lamp ? [lamp.id] : [], value: 80, stop: 'time:08:00', days: [1, 2, 3, 4, 5], fade };
    const days = /i morgon|imorgon/.test(t) ? Array.from(new Set([...base.days, tomorrow])) : base.days;
    upsertSchedule({ ...base, on: true, start: `time:${hh}:${mm}`, days, fade });
    const from = new Date(0, 0, 1, Number(hh), Number(mm) - fade);
    const fh = `${String(from.getHours()).padStart(2, '0')}:${String(from.getMinutes()).padStart(2, '0')}`;
    return { title: `Väckning ${hh}:${mm}.`, detail: `Sovrummet börjar tona upp ${fh}, svagt och varmt, och är fullt ljust ${hh}:${mm}.` };
  }

  if (/mysig|myspys|mys/.test(t)) {
    // Där ni är (köket/vardagsrummet om inget rum sägs): dämpat varmt ljus, lugn musik och en halv grad varmare.
    const rum = rooms.length ? rooms : ['kok'];
    const lampor = P.filter((p) => rum.includes(p.room) && isLightLike(p));
    const media = P.find((p) => p.kind === 'media');
    const varme = P.find((p) => p.kind === 'heat' && rum.includes(p.room));
    setMany({ ...Object.fromEntries(lampor.map((p, i) => [p.id, { on: true, value: i === 0 ? 30 : 20, tone: 'warm' as const }])), ...(media ? { [media.id]: { on: true, value: 20 } } : {}) });
    const h = varme && s.devices[varme.id]; if (varme && h) setDevice(varme.id, { value: Math.min(30, h.value + 0.5), mode: 'comfort', on: true });
    return { title: 'Nu är det mysigt.', detail: [lampor.length ? `${lampor.length} ${lampor.length === 1 ? 'lampa' : 'lampor'} i ${rum.map(roomName).join(' och ')} på 20–30 % i varmt ljus` : 'Inga lampor i rummet', media ? 'lugn musik på 20 %' : '', h ? 'golvvärmen en halv grad varmare' : ''].filter(Boolean).join(', ') + '.' };
  }
  if (/jag går|går nu|hej då|borta/.test(t) && !/larm/.test(t)) {
    applyScene(scene('borta'));
    return { title: 'Ha det bra.', detail: 'Jag har släckt allt, stängt av fläkten och kaffebryggaren, låst och slagit på larmet.' };
  }
  if (/god ?natt|sova|lägga oss/.test(t) && !/larm/.test(t)) {
    const sc = scene('natt'); applyScene(sc);
    return { title: 'Godnatt.', detail: sc.say };
  }
  for (const [re, id, titel] of [[/semester|resa bort|åker bort/, 'semester', 'Trevlig resa.'], [/god morgon|morgonljus/, 'morgon', 'God morgon.'], [/middag/, 'middag', 'Smaklig måltid.'], [/avkoppling|slappna av|koppla av|vila/, 'avkoppling', 'Nu kan du koppla av.']] as [RegExp, string, string][]) {
    if (re.test(t) && !/larm/.test(t)) { const sc = scene(id); if (sc) { applyScene(sc); return { title: titel, detail: sc.say }; } }
  }
  if (/film|bio/.test(t)) {
    const sc = scene('film'); applyScene(sc);
    return { title: 'Filmdags.', detail: sc.say };
  }
  if (/jag är hemma|kommit hem|hemma/.test(t) && !/tänd|släck|larm/.test(t)) {
    applyScene(scene('hemma'));
    return { title: 'Välkommen hem.', detail: 'Larmet är av och ljuset tänt där ni brukar vara.' };
  }

  if (/sparat|spara/.test(t)) {
    // Ärligt: Agir har inte data för en besparing än – visa det som faktiskt mäts.
    return { title: `${fmtNum(Math.round(totalPower(s) * 10) / 10)} kW just nu.`, detail: kwhToday(s) > 0 ? `${fmtNum(Math.round(kwhToday(s) * 10) / 10)} kWh idag, räknat för den tid jag har följt huset. Hur mycket ni sparar kan jag säga när jag har följt huset en månad.` : 'Jag har inte följt huset länge nog idag för att säga hur mycket som gått åt.' };
  }
  if (/elpris|kostar elen|elen kostar|billig/.test(t)) {
    const c = cheapestWindow(), live = priceHours().live;
    return { title: `${fmtNum(priceNow(), 2)} kr/kWh just nu.`, detail: `${live ? 'Spotpris' : 'Uppskattat'}, exkl. moms och nät. Billigast ${c.when} ${c.label}, ${Math.round(c.price * 100)} öre. Då lägger jag golvvärmen${allPlacements(s).some((p) => p.kind === 'charger') ? ' och laddningen' : ''}.` };
  }

  if (/vatt(en|n)/.test(t)) {
    const on = /på|öppna|sätt/.test(t) && !/stäng|av\b/.test(t);
    P.filter((p) => p.kind === 'leak').forEach((p) => setDevice(p.id, { on, alert: false }));
    return on ? { title: 'Vattnet är på.', detail: 'Huvudkranen är öppen igen.' } : { title: 'Vattnet är avstängt.', detail: 'Huvudkranen är stängd. Säg till när du vill slå på det igen.' };
  }

  if (/larm|skalskydd/.test(t)) {
    if (/av|stäng|avlarm/.test(t) && !/skalskydd/.test(t)) {
      if (s.alarm === 'off') return { title: 'Larmet är redan av.', detail: '' };
      return { title: 'Ska jag stänga av larmet?', detail: 'Bekräfta så larmar jag av.', confirm: bekrafta('Larma av', () => { setAlarm('off'); return serverStyr() ? { title: 'Larmar av.', detail: 'Jag säger till om det inte går.' } : { title: 'Avlarmat.', detail: 'Larmet är avstängt.' }; }) };
    }
    if (/skalskydd|hemma/.test(t)) { setAlarm('perimeter'); return { title: 'Skalskyddet är på.', detail: 'Dörrar och fönster larmar, ni kan röra er fritt inne.' }; }
    if (/är|status/.test(t)) return { title: s.alarm === 'off' ? 'Larmet är av.' : 'Larmet är på.', detail: s.alarm === 'full' ? 'Fullt larm.' : s.alarm === 'perimeter' ? 'Skalskydd.' : 'Säg "larma" så slår jag på det.' };
    setAlarm('full'); return { title: 'Larmet är på.', detail: 'Fullt larm. Rörelse i huset larmar direkt till dig.' };
  }

  if (/lås/.test(t)) {
    const lock = P.find((p) => p.kind === 'lock');
    if (!lock) return { title: 'Det finns inget smart lås.', detail: 'Lägg till ett lås under Lägg till enhet.' };
    if (/är|låst\b.*\?|allt låst/.test(t) && !/lås (upp|dörren)/.test(t)) {
      // Svara bara med det låset självt har bekräftat.
      const { lage, senast } = lasLage(lock.id, s); const win = openWindows(s);
      const fonster = win.length ? `Fönstret i ${roomName(win[0].room)} står öppet.` : 'Alla fönster är stängda.';
      if (lage === 'last' || lage === 'olast') return { title: lage === 'last' ? 'Ja, dörren är låst.' : 'Nej, dörren är olåst.', detail: win.length ? `Men f${fonster.slice(1)}` : fonster };
      const senastTxt = senast === null ? '' : ` Senast kända läge: ${senast ? 'låst' : 'olåst'}.`;
      return { title: lage === 'laser' ? 'Dörren håller på att låsas.' : lage === 'laserUpp' ? 'Dörren håller på att låsas upp.' : lage === 'offline' ? 'Jag har ingen kontakt med låset just nu.' : 'Jag vet inte säkert – låset har inte bekräftat sitt läge.', detail: `${senastTxt.trim()} ${fonster}`.trim() };
    }
    if (/upp/.test(t)) {
      const { lage } = lasLage(lock.id, s);
      if (lage === 'olast') return { title: 'Dörren är redan olåst.', detail: '' };
      if (lage !== 'last') return { title: 'Jag kan inte låsa upp just nu.', detail: lage === 'offline' ? 'Jag har ingen kontakt med låset.' : 'Låset har inte bekräftat att det är låst. Försök igen om en stund.' };
      return { title: 'Ska jag låsa upp ytterdörren?', detail: 'Bekräfta så låser jag upp.', confirm: bekrafta('Lås upp', () => { setDevice(lock.id, { on: false }); return serverStyr() ? { title: 'Låser upp ytterdörren.', detail: 'Den låses automatiskt igen om två minuter. Jag säger till om det inte går.' } : { title: 'Dörren är upplåst.', detail: 'Den låses automatiskt igen om två minuter.' }; }) };
    }
    setDevice(lock.id, { on: true });
    // Ett riktigt lås är låst först när låset självt säger det.
    return riktigtLas(lock.id) ? { title: 'Låser ytterdörren.', detail: 'Jag säger till om låset inte svarar.' } : { title: 'Dörren är låst.', detail: 'Ytterdörren låstes nu.' };
  }

  if (/ladd|bilen/.test(t)) {
    const c = P.find((p) => p.kind === 'charger');
    if (!c) return { title: 'Det finns ingen laddbox.', detail: 'Lägg till en laddbox under Lägg till enhet.' };
    if (/paus|stopp|sluta/.test(t)) { setDevice(c.id, { mode: 'pause' }); return { title: 'Laddningen är pausad.', detail: 'Säg "ladda smart" när du vill fortsätta.' }; }
    if (/nu|direkt/.test(t)) { setDevice(c.id, { mode: 'now' }); return { title: 'Laddar nu.', detail: `Elen kostar ${fmtNum(priceNow(), 2)} kr just nu.` }; }
    setDevice(c.id, { mode: 'smart' }); return { title: 'Smart laddning.', detail: `Bilen laddas ${cheapestWindow().when} ${cheapestWindow().label}, när elen är som billigast.` };
  }

  if (/persienn|mörklägg|gardin/.test(t)) {
    const down = /ner|stäng|mörk/.test(t);
    inRooms('blind').forEach((p) => setDevice(p.id, { on: true, value: down ? 0 : 100 }));
    return { title: down ? 'Persiennerna går ner.' : 'Persiennerna går upp.', detail: rooms.length ? `I ${rooms.map(roomName).join(' och ')}.` : 'I hela huset.' };
  }

  if (/musik|högtalar|volym|spela/.test(t)) {
    const n = num(t);
    const stop = /stäng|av|pausa|tyst/.test(t);
    inRooms('media').forEach((p) => setDevice(p.id, stop ? { on: false } : { on: true, ...(n !== null ? { value: Math.min(100, n) } : {}) }));
    return { title: stop ? 'Musiken är pausad.' : 'Musiken spelar.', detail: n !== null && !stop ? `Volym ${n} %.` : '' };
  }

  if (/grad|varm|kall|värme|temperatur/.test(t)) {
    const heats = inRooms('heat');
    const n = num(t);
    if (/hur|vad är/.test(t) && n === null) {
      const temp = (id: string) => s.devices[id]?.reading ?? 21;
      if (rooms.length) {
        const r = heats.map((h) => `${fmtTemp(temp(h.id))} i ${roomName(h.room)}`).join(', ');
        // Rummet har ingen golvvärme (t.ex. altanen): svara med utetemperaturen.
        if (!r) return { title: s.outdoor !== null ? `Ute är det ${fmtTemp(s.outdoor)}.` : 'Det finns ingen termometer där.', detail: s.outdoor === null ? 'Välj ort under Inställningar så visar jag utetemperaturen.' : '' };
        return { title: r[0].toUpperCase() + r.slice(1) + '.', detail: s.outdoor !== null ? `Ute är det ${fmtTemp(s.outdoor)}.` : '' };
      }
      if (!heats.length) return { title: `${fmtTemp(indoorTemp(s))} inne.`, detail: s.outdoor !== null ? `Ute är det ${fmtTemp(s.outdoor)}.` : '' };
      const sorted = [...heats].sort((a, b) => temp(b.id) - temp(a.id));
      const hi = sorted[0], lo = sorted[sorted.length - 1];
      return { title: `${fmtTemp(indoorTemp(s))} inne.`, detail: `Varmast i ${roomName(hi.room)} ${fmtTemp(temp(hi.id))}, svalast i ${roomName(lo.room)} ${fmtTemp(temp(lo.id))}.${s.outdoor !== null ? ` Ute är det ${fmtTemp(s.outdoor)}.` : ''}` };
    }
    const delta = /varmare|höj/.test(t) ? 1 : /kallare|sänk/.test(t) ? -1 : 0;
    const patch = (st: DeviceState): Partial<DeviceState> => ({ on: true, mode: 'comfort', value: Math.max(15, Math.min(30, n !== null ? Math.round(n * 2) / 2 : st.value + delta)) });
    heats.forEach((h) => { const st = s.devices[h.id]; if (st) setDevice(h.id, patch(st)); });
    const where = rooms.length ? rooms.map(roomName).join(' och ') : 'alla rum';
    return { title: n !== null ? `${fmtTemp(Math.round(n * 2) / 2)} i ${where}.` : delta > 0 ? `Varmare i ${where}.` : `Svalare i ${where}.`, detail: 'Golvvärmen ställs om nu. Det tar ungefär en timme att märka.' };
  }

  const tand = /tänd|på/.test(t) && !/släck/.test(t);
  const slack = /släck|stäng av|mörkt/.test(t);
  if (tand || slack || /ljus|lampa|lampor|dimma|procent|%/.test(t)) {
    const lamps = inRooms('light');
    const n = num(t);
    if (slack) {
      const targets = rooms.length ? lamps : lightsOn(s);
      targets.forEach((p) => setDevice(p.id, { on: false }));
      return { title: rooms.length ? `Släckt i ${rooms.map(roomName).join(' och ')}.` : 'Allt är släckt.', detail: targets.length ? `${targets.length} ${targets.length === 1 ? 'lampa' : 'lampor'} släcktes.` : 'Det var redan mörkt.' };
    }
    const tone = /varm/.test(t) ? 'warm' : /kall|vit/.test(t) ? 'cool' : undefined;
    lamps.forEach((p) => setDevice(p.id, { on: true, ...(n !== null ? { value: Math.max(1, Math.min(100, n)) } : {}), ...(tone ? { tone } : {}) }));
    return { title: rooms.length ? `Tänt i ${rooms.map(roomName).join(' och ')}.` : 'Allt är tänt.', detail: n !== null ? `${n} % ljusstyrka.` : `${lamps.length} ${lamps.length === 1 ? 'lampa' : 'lampor'}.` };
  }

  logEvent('agir', 'Agir förstod inte', `"${input}"`);
  return { title: 'Det kan jag inte än.', detail: 'Prova "släck i köket", "22 grader i badrummet", "lås dörren" eller "godnatt".' };
}

export const SUGGESTIONS = ['Gör det mysigt', 'Jag går nu', 'Väck mig 06:30', 'Vad kostar elen?', 'Godnatt'];
