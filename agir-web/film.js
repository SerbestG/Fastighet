/* Agir Home – filmisk sida: huset tänds när man scrollar, rummen går att tända, "alla har gått", värmeräknare och bokning. */
{
  const SUPABASE = 'https://owbfmtzlcbezfhpheyje.supabase.co';
  const KEY = 'sb_publishable_s0SVJrgHiCxMfxypg6kyqg_SXnrYqZA';
  const $ = (s) => document.querySelector(s);
  const lugn = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tal = (v, d = 0) => v.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });

  /* 1. Huset tänds när man scrollar genom första scenen. */
  const scen = $('#scen-hus');
  const flyt = $('#flyt');
  const pa = () => {
    const r = scen.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight)));
    const ljus = lugn ? 1 : Math.min(1, p * 1.4);
    scen.style.setProperty('--p', ljus.toFixed(3));
    $('#hus-lampor').textContent = `${Math.round(ljus * 12)} / 12`;
    $('#hus-temp').textContent = `${tal(20.5 + ljus * 1, 1)}°`;
    $('#hus-led').textContent = ljus > 0.98 ? 'Välkommen hem' : ljus > 0.02 ? 'Tänder' : 'Kväll';
    flyt.classList.toggle('syns', r.bottom < innerHeight * 0.6 && $('#boka').getBoundingClientRect().top > innerHeight);
  };
  addEventListener('scroll', pa, { passive: true }); addEventListener('resize', pa); pa();

  /* 2. Rummen: tryck för att tända. Bildens ljus följer hur många som lyser. */
  const RUM = [
    { id: 'vardagsrum', namn: 'Vardagsrum', w: 54 },
    { id: 'kok', namn: 'Kök', w: 42 },
    { id: 'matplats', namn: 'Matplats', w: 18 },
    { id: 'hall', namn: 'Hall', w: 12 },
    { id: 'ute', namn: 'Utebelysning', w: 24 },
  ];
  const lyser = new Set();
  const lista = $('#rumslista');
  const rita = () => {
    lista.innerHTML = RUM.map((r) => `<button type="button" data-rum="${r.id}" aria-pressed="${lyser.has(r.id)}"><span>${r.namn}<small>${lyser.has(r.id) ? `På · ${r.w} W` : 'Av'}</small></span><i aria-hidden="true"></i></button>`).join('');
    const n = lyser.size, w = RUM.filter((r) => lyser.has(r.id)).reduce((a, r) => a + r.w, 0);
    $('#rum-antal').textContent = `${n} / ${RUM.length}`;
    $('#rum-watt').textContent = `${w} W`;
    $('#rum-bild').style.setProperty('--ljus', Math.sqrt(n / RUM.length).toFixed(3));
    $('#rum-chip').textContent = n === 0 ? 'Allt släckt' : n === RUM.length ? 'Allt tänt' : `${n} ${n === 1 ? 'rum tänt' : 'rum tända'}`;
  };
  lista.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const id = b.dataset.rum; lyser.has(id) ? lyser.delete(id) : lyser.add(id);
    rita(); lista.querySelector(`[data-rum="${id}"]`).focus();
  });
  document.querySelectorAll('[data-scen]').forEach((b) => b.addEventListener('click', () => {
    lyser.clear();
    if (b.dataset.scen === 'mys') ['vardagsrum', 'matplats', 'ute'].forEach((x) => lyser.add(x));
    if (b.dataset.scen === 'allt') RUM.forEach((r) => lyser.add(r.id));
    rita();
  }));
  rita();

  /* 3. Alla har gått: stegen bockas av i realtid. */
  const gaKnapp = $('#ga-knapp'), steg = [...document.querySelectorAll('#ga-steg li')], dorr = $('#dorr-bild');
  let timer = null;
  gaKnapp.addEventListener('click', () => {
    if (timer) return;
    steg.forEach((s) => s.classList.remove('klar'));
    dorr.style.setProperty('--dorr', 1);
    gaKnapp.disabled = true;
    const start = performance.now();
    timer = setInterval(() => {
      const t = (performance.now() - start) / 1000;
      $('#ga-tid').textContent = `${tal(Math.min(t, 5), 1)} s`;
      steg.forEach((s) => { if (t >= Number(s.dataset.t)) s.classList.add('klar'); });
      if (t >= 1.4) dorr.style.setProperty('--dorr', 0.45);
      if (t >= 5) {
        clearInterval(timer); timer = null;
        gaKnapp.disabled = false; gaKnapp.textContent = 'Kom hem igen';
        gaKnapp.onclick = () => { steg.forEach((s) => s.classList.remove('klar')); dorr.style.setProperty('--dorr', 1); $('#ga-tid').textContent = '0,0 s'; gaKnapp.textContent = 'Lämna hemmet'; gaKnapp.onclick = null; };
      }
    }, lugn ? 500 : 50);
  });

  /* 4. Värmeräknare: typisk prisskillnad mellan dygnets dyra och billiga timmar en vinterdag (kr/kWh, exempel). */
  const SPREAD = { SE1: 0.25, SE2: 0.35, SE3: 0.9, SE4: 1.2 };
  let omr = 'SE2';
  const varme = () => {
    const rum = Number($('#v-rum-in').value);
    $('#v-rum').textContent = rum;
    const kwh = rum * 1500 / 3;
    $('#v-kwh').textContent = `${tal(Math.round(kwh / 50) * 50)} kWh`;
    $('#v-kr').textContent = `ca ${tal(Math.round(kwh * SPREAD[omr] / 50) * 50)} kr`;
  };
  $('#v-rum-in').addEventListener('input', varme);
  $('#v-omr').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    omr = b.dataset.o; $('#v-omr').querySelectorAll('button').forEach((x) => x.classList.toggle('pa', x === b)); varme();
  });
  varme();

  /* 5. Bokning: vardagar framåt, val med ett tryck, sparas som förfrågan. */
  const dagar = [];
  for (let d = new Date(), i = 0; dagar.length < 6 && i < 14; i++) {
    d = new Date(Date.now() + (i + 1) * 86400000);
    if (d.getDay() !== 0 && d.getDay() !== 6) dagar.push(d);
  }
  $('#b-dag').innerHTML = dagar.map((d, i) => `<button type="button" data-v="${d.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' })}"${i === 0 ? ' class="pa"' : ''}>${d.toLocaleDateString('sv-SE', { weekday: 'short' }).replace('.', '')}<b>${d.getDate()}</b></button>`).join('');
  const valt = (id) => document.querySelector(`#${id} .pa`)?.dataset.v ?? '';
  ['b-jobb', 'b-dag', 'b-tid'].forEach((id) => $(`#${id}`).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $(`#${id}`).querySelectorAll('button').forEach((x) => x.classList.toggle('pa', x === b));
  }));
  document.querySelectorAll('[data-jobb]').forEach((a) => a.addEventListener('click', () => {
    $('#b-jobb').querySelectorAll('button').forEach((x) => x.classList.toggle('pa', x.dataset.v === a.dataset.jobb));
  }));
  const svar = $('#b-svar');
  const visa = (t, fel) => { svar.hidden = false; svar.textContent = t; svar.classList.toggle('fel', !!fel); };
  $('#bokning').addEventListener('submit', async (e) => {
    e.preventDefault();
    const namn = $('#b-namn').value.trim(), tel = $('#b-tel').value.trim(), post = $('#b-post').value.trim();
    if (!namn) { visa('Skriv ditt namn.', true); $('#b-namn').focus(); return; }
    if (tel.replace(/\D/g, '').length < 6) { visa('Skriv ett telefonnummer vi kan nå dig på.', true); $('#b-tel').focus(); return; }
    const knapp = $('#b-knapp'); knapp.disabled = true; knapp.textContent = 'Skickar …';
    try {
      const res = await fetch(`${SUPABASE}/rest/v1/leads`, {
        method: 'POST',
        headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ name: namn, phone: tel, email: null, postcode: post || null, interest: [valt('b-jobb')], message: `Önskad tid för hembesök: ${valt('b-dag')} kl ${valt('b-tid')}.`, source: 'webb' }),
      });
      if (!res.ok) throw new Error(String(res.status));
      document.querySelectorAll('#bokning input, #bokning button').forEach((x) => { x.disabled = true; });
      visa(`Tack ${namn.split(' ')[0]}! Vi ringer ${tel} och bekräftar ${valt('b-dag')} kl ${valt('b-tid')}.`);
      knapp.textContent = 'Skickat';
    } catch {
      visa('Det gick inte att skicka just nu. Kontrollera uppkopplingen och försök igen.', true);
      knapp.disabled = false; knapp.textContent = 'Skicka förfrågan';
    }
  });
}
