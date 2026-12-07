{
  const SUPABASE = 'https://owbfmtzlcbezfhpheyje.supabase.co';
  const KEY = 'sb_publishable_s0SVJrgHiCxMfxypg6kyqg_SXnrYqZA';

  /* Navigering: genomskinlig över fotot, ljus när man scrollat. */
  const nav = document.getElementById('nav');
  const hero = document.querySelector('.hero');
  const knapp = document.getElementById('menyknapp');
  const lage = () => nav.classList.toggle('fast', window.scrollY > (hero ? hero.offsetHeight - 90 : 40));
  window.addEventListener('scroll', lage, { passive: true });
  lage();
  knapp.addEventListener('click', () => {
    const open = nav.classList.toggle('oppen');
    knapp.setAttribute('aria-expanded', String(open));
  });
  document.querySelectorAll('.nav-lankar a').forEach((a) => a.addEventListener('click', () => {
    nav.classList.remove('oppen');
    knapp.setAttribute('aria-expanded', 'false');
  }));

  /* Prisdiagram: ett typiskt novemberdygn i SE3 (kr/kWh, spotpris). */
  const PRIS = [0.24, 0.2, 0.18, 0.18, 0.19, 0.26, 0.58, 1.12, 1.34, 0.96, 0.71, 0.62, 0.55, 0.52, 0.58, 0.74, 1.18, 1.62, 1.84, 1.41, 0.98, 0.72, 0.51, 0.33];
  const max = Math.max(...PRIS);
  let best = 0, bestSum = Infinity;
  for (let h = 0; h <= 21; h++) { const s = PRIS[h] + PRIS[h + 1] + PRIS[h + 2]; if (s < bestSum) { bestSum = s; best = h; } }
  const dyraste = [...PRIS].map((p, h) => [p, h]).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]);
  const kr = (v) => v.toFixed(2).replace('.', ',');
  const staplar = document.getElementById('staplar');
  staplar.innerHTML = PRIS.map((p, h) => {
    const cls = h >= best && h < best + 3 ? ' billig' : dyraste.includes(h) ? ' dyr' : '';
    return `<span class="stapel${cls}" style="height:${Math.max(3, (p / max) * 100).toFixed(1)}%" title="${String(h).padStart(2, '0')}:00 · ${kr(p)} kr/kWh"></span>`;
  }).join('');
  const billigSnitt = bestSum / 3;
  const dyrSnitt = dyraste.reduce((a, h) => a + PRIS[h], 0) / 3;
  document.getElementById('sparkr').textContent = `${Math.round((dyrSnitt - billigSnitt) * 100)} öre`;
  // 40 kWh laddat 02–05 jämfört med 11–14.
  const natt = 40 * billigSnitt, dag = 40 * ((PRIS[11] + PRIS[12] + PRIS[13]) / 3);
  document.getElementById('sparbil').textContent = `${Math.round(dag - natt)} kr`;

  /* Paketknappar förväljer i formuläret. */
  const valen = [...document.querySelectorAll('#f-val input')];
  document.querySelectorAll('[data-paket]').forEach((a) => a.addEventListener('click', () => {
    const p = a.getAttribute('data-paket');
    const map = { Ljus: ['Ljus'], Hem: ['Ljus', 'Värme', 'Lås och larm'], 'Hela huset': ['Hela huset'], Installatör: ['Installatör'] };
    valen.forEach((v) => { v.checked = (map[p] || []).includes(v.value); });
  }));


  /* Prisräknare. Alla priser inkl. moms – ändra här. */
  const PRISLISTA = {
    timpris: 795,          // elektriker, kr/tim inkl. moms
    rot: 0.30,             // ROT-avdrag på arbetet
    gront: 0.50,           // grönt avdrag för laddbox: på arbete och material
    start: { pris: 0, tid: 1 },               // framkörning och driftsättning
    hub: { pris: 649, tid: 0.5 },             // Agir Hub, ingår alltid
    dimmer: { pris: 399, tid: 0.5 },
    rela: { pris: 529, tid: 0.5 },
    knapp: { pris: 289, tid: 0.1 },
    termostat: { pris: 749, tid: 0.75 },
    las: { pris: 2490, tid: 1 },
    larm: { pris: 1490, tid: 0.75 },          // siren och knappsats
    sensor: { pris: 349, tid: 0.2 },          // dörr- och fönstersensor
    rorelse: { pris: 449, tid: 0.25 },
    kamera: { pris: 1490, tid: 1 },
    laddbox: { pris: 8990, tid: 3 },
    bevakning: 349,       // kamerabevakning med larmcentral och väktare, kr/mån per hushåll (kamerorna köps en gång)
  };
  const RADER = [
    { id: 'dimmer', grupp: 'Ljus och värme', en: 'lampa att dimra', fler: 'lampor att dimra', namn: 'Lampor att dimra', info: 'Taklampor, spotlights och LED-lister', max: 40 },
    { id: 'rela', en: 'av/på-punkt', fler: 'av/på-punkter', namn: 'Av och på', info: 'Utebelysning, fläkt eller kaffebryggare', max: 20 },
    { id: 'knapp', en: 'trådlös knapp', fler: 'trådlösa knappar', namn: 'Trådlösa knappar', info: 'Sitter där du vill, t.ex. vid sängen eller dörren', max: 20 },
    { id: 'termostat', en: 'rum med golvvärme', fler: 'rum med golvvärme', namn: 'Rum med golvvärme', info: 'En termostat per rum', max: 12 },
    { id: 'las', en: 'smart lås', namn: 'Smart lås', info: 'Ytterdörren låser sig själv', bool: true, grupp: 'Säkerhet' },
    { id: 'larm', en: 'larm med siren', namn: 'Larm med siren', info: 'Siren och knappsats vid dörren', bool: true },
    { id: 'sensor', en: 'dörr- eller fönstersensor', fler: 'dörr- och fönstersensorer', namn: 'Dörrar och fönster', info: 'Skalskydd: larmar när något öppnas', max: 30 },
    { id: 'rorelse', en: 'rörelsevakt', fler: 'rörelsevakter', namn: 'Rörelsevakter', info: 'Larmar när ni är borta, tänder när ni är hemma', max: 12 },
    { id: 'kamera', en: 'kamera', fler: 'kameror', namn: 'Kameror', info: 'Inne eller ute, live-bild i appen · bevakning med larmcentral och väktare 349 kr/mån', max: 8 },
    { id: 'laddbox', grupp: 'Energi', en: 'laddbox 11 kW', namn: 'Laddbox 11 kW', info: 'Laddar när elen är billigast · grönt avdrag 50 %', bool: true },
  ];
  const PRESET = {
    ljus: { dimmer: 6, rela: 1, knapp: 2, termostat: 0, las: 0, larm: 0, sensor: 0, rorelse: 0, kamera: 0, laddbox: 0 },
    hem: { dimmer: 10, rela: 2, knapp: 3, termostat: 2, las: 1, larm: 1, sensor: 4, rorelse: 2, kamera: 1, laddbox: 0 },
    huset: { dimmer: 16, rela: 4, knapp: 5, termostat: 4, las: 1, larm: 1, sensor: 8, rorelse: 4, kamera: 3, laddbox: 1 },
    djurhuden: { dimmer: 5, rela: 2, knapp: 1, termostat: 3, las: 1, larm: 1, sensor: 3, rorelse: 1, kamera: 1, laddbox: 1 },
  };
  let val = { ...PRESET.hem };
  const krf = (v) => `${Math.round(v).toLocaleString('sv-SE')} kr`;
  const rader = document.getElementById('r-rader');
  const rita = () => {
    rader.innerHTML = RADER.map((r) => (r.grupp ? `<p class="r-grupp">${r.grupp}</p>` : '') + (r.bool
      ? `<div class="r-rad"><b>${r.namn}</b><small>${r.info} · <span class="nw">${r.manad ? `${krf(PRISLISTA[r.id].manad)}/mån` : krf(PRISLISTA[r.id].pris)}</span></small><span class="r-styr"><button type="button" class="r-vaxla" role="switch" aria-checked="${!!val[r.id]}" aria-label="${r.namn}" data-vaxla="${r.id}"><span></span></button></span></div>`
      : `<div class="r-rad"><b>${r.namn}</b><small>${r.info} · <span class="nw">${krf(PRISLISTA[r.id].pris)}/st</span></small><span class="r-styr"><button type="button" aria-label="Färre: ${r.namn}" data-steg="${r.id}" data-d="-1" ${val[r.id] <= 0 ? 'disabled' : ''}>−</button><output aria-live="polite">${val[r.id]}</output><button type="button" aria-label="Fler: ${r.namn}" data-steg="${r.id}" data-d="1" ${val[r.id] >= r.max ? 'disabled' : ''}>+</button></span></div>`)).join('');
    const P = PRISLISTA;
    let prod = P.hub.pris, tid = P.start.tid + P.hub.tid;
    for (const r of RADER) { if (r.id === 'laddbox') continue; const n = val[r.id] || 0; prod += n * P[r.id].pris; tid += n * P[r.id].tid; }
    tid = Math.ceil(tid * 2) / 2;
    // Laddboxen ger grönt avdrag (på arbete och material) i stället för ROT.
    const ladd = val.laddbox ? P.laddbox.pris + P.laddbox.tid * P.timpris : 0;
    const gront = ladd * P.gront;
    const arbete = tid * P.timpris, rot = arbete * P.rot, total = prod + arbete - rot + ladd - gront;
    const avrunda = (v) => Math.round(v / 100) * 100;
    document.getElementById('r-total').textContent = `ca ${krf(avrunda(total))}`;
    document.getElementById('r-flyt-summa').textContent = `ca ${krf(avrunda(total))}${val.kamera ? ` + ${P.bevakning}/mån` : ''}`;
    document.getElementById('r-delar').innerHTML =
      `<dt>Produkter inkl. Agir Hub</dt><dd>${krf(prod)}</dd>` +
      `<dt>Elektriker, ca ${String(tid).replace('.', ',')} tim</dt><dd>${krf(arbete)}</dd>` +
      `<dt class="r-minus">ROT-avdrag ${Math.round(P.rot * 100)} %</dt><dd class="r-minus">−${krf(rot)}</dd>` +
      (ladd ? `<dt>Laddbox med installation</dt><dd>${krf(ladd)}</dd><dt class="r-minus">Grönt avdrag ${Math.round(P.gront * 100)} %</dt><dd class="r-minus">−${krf(gront)}</dd>` : '') +
      `<dt class="r-sum">Att betala</dt><dd class="r-sum">${krf(total)}</dd>` +
      (val.kamera ? `<dt class="r-manad">Kamerabevakning med larmcentral</dt><dd class="r-manad">${krf(P.bevakning)}/mån</dd>` : '');
    const vald = RADER.filter((r) => val[r.id]).map((r) => (r.bool ? r.en : `${val[r.id]} ${val[r.id] === 1 ? r.en : r.fler}`));
    rita.sammanfattning = `Prisräknaren: ${vald.join(', ')} – ca ${krf(avrunda(total))} efter avdrag${val.kamera ? ` + kamerabevakning med larmcentral ${krf(P.bevakning)}/mån` : ''}.`;
  };
  rader.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.steg) { const r = RADER.find((x) => x.id === b.dataset.steg); val[r.id] = Math.max(0, Math.min(r.max, (val[r.id] || 0) + Number(b.dataset.d))); }
    if (b.dataset.vaxla) val[b.dataset.vaxla] = val[b.dataset.vaxla] ? 0 : 1;
    document.querySelectorAll('[data-preset]').forEach((x) => x.classList.remove('is-on'));
    const fokus = b.getAttribute('aria-label');
    rita();
    const ny = [...rader.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === fokus);
    if (ny && !ny.disabled) ny.focus();
  });
  document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
    val = { ...PRESET[b.dataset.preset] };
    document.querySelectorAll('[data-preset]').forEach((x) => x.classList.toggle('is-on', x === b));
    rita();
  }));
  document.getElementById('r-boka').addEventListener('click', () => {
    const m = document.getElementById('f-medd');
    if (!m.value.includes('Prisräknaren')) m.value = (m.value ? m.value + '\n' : '') + rita.sammanfattning;
    const map = { Ljus: val.dimmer || val.rela, Värme: val.termostat, 'Lås och larm': val.las || val.larm || val.sensor || val.rorelse || val.kamera, Laddbox: val.laddbox };
    valen.forEach((v) => { if (v.value in map) v.checked = !!map[v.value]; });
  });
  rita();
  // På mobilen: priset i en smal rad längst ner medan man väljer.
  const flyt = document.getElementById('r-flyt');
  const rVal = document.querySelector('.r-val'), rSumma = document.querySelector('.r-summa');
  const flytLage = () => {
    const v = rVal.getBoundingClientRect(), su = rSumma.getBoundingClientRect();
    flyt.hidden = !(innerWidth < 900 && v.top < innerHeight - 120 && v.bottom > 120 && su.top > innerHeight - 40);
  };
  addEventListener('scroll', flytLage, { passive: true });
  addEventListener('resize', flytLage);
  flytLage();

  const lugn = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tal = (v, d = 0) => v.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });

  /* Huset tänds när man scrollar förbi första bilden. */
  const husPa = () => {
    if (!hero) return;
    const r = hero.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight)));
    const ljus = lugn ? 1 : Math.min(1, p * 1.4);
    hero.style.setProperty('--p', ljus.toFixed(3));
    document.getElementById('hus-lampor').textContent = `${Math.round(ljus * 12)} / 12`;
    document.getElementById('hus-temp').textContent = `${tal(20.5 + ljus, 1)}°`;
    document.getElementById('hus-led').textContent = ljus > 0.98 ? 'Välkommen hem' : ljus > 0.02 ? 'Tänder' : 'Kväll';
  };
  addEventListener('scroll', husPa, { passive: true }); addEventListener('resize', husPa); husPa();

  /* Prova själv: rummen tänds. Bildens ljus följer hur många som lyser. */
  const RUM = [
    { id: 'vardagsrum', namn: 'Vardagsrum', w: 54 },
    { id: 'kok', namn: 'Kök', w: 42 },
    { id: 'matplats', namn: 'Matplats', w: 18 },
    { id: 'hall', namn: 'Hall', w: 12 },
    { id: 'ute', namn: 'Utebelysning', w: 24 },
  ];
  const lyser = new Set();
  const rumslista = document.getElementById('rumslista');
  const ritaRum = () => {
    rumslista.innerHTML = RUM.map((r) => `<button type="button" data-rum="${r.id}" aria-pressed="${lyser.has(r.id)}"><span>${r.namn}<small>${lyser.has(r.id) ? `På · ${r.w} W` : 'Av'}</small></span><i aria-hidden="true"></i></button>`).join('');
    const n = lyser.size, w = RUM.filter((r) => lyser.has(r.id)).reduce((a, r) => a + r.w, 0);
    document.getElementById('rum-antal').textContent = `${n} / ${RUM.length}`;
    document.getElementById('rum-watt').textContent = `${w} W`;
    document.getElementById('rum-bild').style.setProperty('--ljus', Math.sqrt(n / RUM.length).toFixed(3));
    document.getElementById('rum-chip').textContent = n === 0 ? 'Allt släckt' : n === RUM.length ? 'Allt tänt' : `${n} ${n === 1 ? 'rum tänt' : 'rum tända'}`;
  };
  rumslista.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const id = b.dataset.rum; if (lyser.has(id)) lyser.delete(id); else lyser.add(id);
    ritaRum(); rumslista.querySelector(`[data-rum="${id}"]`).focus();
  });
  document.querySelectorAll('[data-scen]').forEach((b) => b.addEventListener('click', () => {
    lyser.clear();
    if (b.dataset.scen === 'mys') ['vardagsrum', 'matplats', 'ute'].forEach((x) => lyser.add(x));
    if (b.dataset.scen === 'allt') RUM.forEach((r) => lyser.add(r.id));
    ritaRum();
  }));
  ritaRum();

  /* Prova själv: alla har gått. Stegen bockas av i realtid; andra trycket återställer. */
  const gaKnapp = document.getElementById('ga-knapp');
  const gaSteg = [...document.querySelectorAll('#ga-steg li')];
  const dorr = document.getElementById('dorr-bild');
  let gaTimer = null, gaKlar = false;
  gaKnapp.addEventListener('click', () => {
    if (gaTimer) return;
    gaSteg.forEach((x) => x.classList.remove('klar'));
    dorr.style.setProperty('--dorr', 1);
    if (gaKlar) { gaKlar = false; document.getElementById('ga-tid').textContent = '0,0 s'; gaKnapp.textContent = 'Lämna hemmet'; return; }
    gaKnapp.disabled = true;
    const start = performance.now();
    gaTimer = setInterval(() => {
      const t = (performance.now() - start) / 1000;
      document.getElementById('ga-tid').textContent = `${tal(Math.min(t, 5), 1)} s`;
      gaSteg.forEach((x) => { if (t >= Number(x.dataset.t)) x.classList.add('klar'); });
      if (t >= 1.4) dorr.style.setProperty('--dorr', 0.4);
      if (t >= 5) { clearInterval(gaTimer); gaTimer = null; gaKlar = true; gaKnapp.disabled = false; gaKnapp.textContent = 'Kom hem igen'; }
    }, lugn ? 500 : 50);
  });

  /* Bokning: vardagar framåt och en tid, valda med ett tryck. */
  const dagar = [];
  for (let i = 1; dagar.length < 6 && i < 14; i++) {
    const d = new Date(Date.now() + i * 86400000);
    if (d.getDay() !== 0 && d.getDay() !== 6) dagar.push(d);
  }
  document.getElementById('f-dag').innerHTML = dagar.map((d, i) => `<button type="button" aria-pressed="${i === 0}" data-v="${d.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' })}">${d.toLocaleDateString('sv-SE', { weekday: 'short' }).replace('.', '')}<b>${d.getDate()}</b></button>`).join('');
  ['f-dag', 'f-tid'].forEach((id) => document.getElementById(id).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    document.getElementById(id).querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  const valt = (id) => document.querySelector(`#${id} [aria-pressed="true"]`)?.dataset.v ?? '';

  /* Formuläret: sparas i Agir-molnet. */
  const f = document.getElementById('formular');
  const svar = document.getElementById('f-svar');
  const visa = (text, fel) => { svar.hidden = false; svar.textContent = text; svar.classList.toggle('fel', !!fel); };
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const namn = document.getElementById('f-namn').value.trim();
    const tel = document.getElementById('f-tel').value.trim();
    const epost = document.getElementById('f-epost').value.trim();
    const post = document.getElementById('f-post').value.trim();
    const medd = document.getElementById('f-medd').value.trim();
    if (!namn) { visa('Skriv ditt namn.', true); document.getElementById('f-namn').focus(); return; }
    if (tel.replace(/\D/g, '').length < 6) { visa('Skriv ett telefonnummer vi kan nå dig på.', true); document.getElementById('f-tel').focus(); return; }
    if (epost && !/^\S+@\S+\.\S+$/.test(epost)) { visa('E-postadressen ser inte riktig ut.', true); document.getElementById('f-epost').focus(); return; }
    const knappen = document.getElementById('f-knapp');
    knappen.disabled = true; knappen.textContent = 'Skickar …';
    try {
      const res = await fetch(`${SUPABASE}/rest/v1/leads`, {
        method: 'POST',
        headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ name: namn, phone: tel, email: epost || null, postcode: post || null, interest: valen.filter((v) => v.checked).map((v) => v.value), message: [`Önskad tid för hembesök: ${valt('f-dag')} kl ${valt('f-tid')}.`, medd].filter(Boolean).join('\n'), source: 'webb' }),
      });
      if (!res.ok) throw new Error(String(res.status));
      f.querySelectorAll('input, textarea, button').forEach((x) => { x.disabled = true; });
      visa(`Tack ${namn.split(' ')[0]}! Vi ringer ${tel} och bekräftar ${valt('f-dag')} kl ${valt('f-tid')}.`);
      knappen.textContent = 'Skickat';
    } catch {
      visa('Det gick inte att skicka just nu. Kontrollera uppkopplingen och försök igen.', true);
      knappen.disabled = false; knappen.textContent = 'Skicka';
    }
  });

  /* Sektionerna glider in när de kommer i bild (inte om man valt mindre rörelse). */
  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const els = [...document.querySelectorAll('.in')];
    els.forEach((el) => { if (el.getBoundingClientRect().top < innerHeight) el.classList.add('syns'); });
    document.documentElement.classList.add('anim');
    const io = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add('syns'); io.unobserve(en.target); }
    }), { rootMargin: '0px 0px -8% 0px' });
    els.forEach((el) => io.observe(el));
  }
}
