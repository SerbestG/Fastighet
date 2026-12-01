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
        body: JSON.stringify({ name: namn, phone: tel, email: epost || null, postcode: post || null, interest: valen.filter((v) => v.checked).map((v) => v.value), message: medd || null, source: 'webb' }),
      });
      if (!res.ok) throw new Error(String(res.status));
      f.querySelectorAll('input, textarea, button').forEach((x) => { x.disabled = true; });
      visa(`Tack ${namn.split(' ')[0]}! Vi hör av oss på ${tel} för att boka en tid.`);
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
