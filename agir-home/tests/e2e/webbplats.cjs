const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); let ok = 0, fail = 0;
  const t = (c, m) => { if (c) ok++; else { fail++; console.log('FAIL', m); } };
  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const p = await b.newPage({ viewport: vp });
    const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    let lead = null;
    await p.route('**/rest/v1/leads', async (r) => { lead = JSON.parse(r.request().postData()); await r.fulfill({ status: 201, body: '' }); });
    await p.goto('http://localhost:4190/', { waitUntil: 'networkidle' });
    t((await p.textContent('#hus-lampor')) === '0 / 12', 'lampor 0');
    await p.evaluate(() => scrollTo(0, innerHeight * 1.2)); await p.waitForTimeout(300);
    const l = await p.textContent('#hus-lampor'); t(l === '12 / 12', 'lampor efter scroll ' + l);
    await p.click('#rumslista [data-rum="kok"]');
    t((await p.textContent('#rum-watt')) === '42 W', 'watt kök');
    await p.click('[data-scen="allt"]'); t((await p.textContent('#rum-antal')) === '5 / 5', 'allt');
    await p.click('[data-scen="av"]'); t((await p.textContent('#rum-chip')) === 'Allt släckt', 'av');
    await p.click('[data-scen="mys"]'); t((await p.textContent('#rum-antal')) === '3 / 5', 'mys');
    await p.click('#ga-knapp'); await p.waitForTimeout(5400);
    t((await p.$$('#ga-steg li.klar')).length === 5, 'ga steg');
    t((await p.textContent('#ga-knapp')) === 'Kom hem igen', 'kom hem');
    await p.click('#ga-knapp'); t((await p.$$('#ga-steg li.klar')).length === 0, 'reset');
    t((await p.$$('#f-dag button')).length === 6, 'dagar');
    await p.click('#f-dag button:nth-child(3)'); await p.click('#f-tid [data-v="13–15"]');
    await p.fill('#f-namn', 'Test Testsson'); await p.fill('#f-tel', '070 123 45 67');
    await p.click('#f-knapp'); await p.waitForTimeout(500);
    t(lead && /Önskad tid för hembesök: .+ kl 13–15\./.test(lead.message), 'lead msg ' + JSON.stringify(lead));
    t(/bekräftar .+ kl 13–15/.test(await p.textContent('#f-svar')), 'svar');
    const w = await p.evaluate(() => document.documentElement.scrollWidth); t(w <= vp.width, 'scrollbredd ' + w);
    t(errs.length === 0, 'fel ' + errs.join(' | '));
    await p.goto('http://localhost:4190/', { waitUntil: 'networkidle' });
    await p.screenshot({ path: `${__dirname}/mix-hero-${vp.width}.png` });
    await p.evaluate(() => scrollTo(0, innerHeight * 1.1)); await p.waitForTimeout(300);
    await p.screenshot({ path: `${__dirname}/mix-hero2-${vp.width}.png` });
    for (const id of ['prova', 'tryggheten', 'boka']) { await p.$eval('#' + id, (e) => e.scrollIntoView()); await p.waitForTimeout(900); await p.screenshot({ path: `${__dirname}/mix-${id}-${vp.width}.png` }); }
    await p.close();
  }
  console.log('OK', ok, 'FAIL', fail); await b.close();
})();
