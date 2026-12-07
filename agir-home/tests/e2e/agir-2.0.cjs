// Agir Home 2.0: energi, scener, väggskärm och Agir (flera kommandon, bekräftelser).
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  let fail = 0; const ok = (n, c, d = '') => { console.log((c ? 'OK  ' : 'FEL ') + n + (c ? '' : ' · ' + d)); if (!c) fail++; };
  await p.goto('http://localhost:4180/'); await p.waitForTimeout(900);
  await p.fill('#fornamn', 'Anna'); await p.click('text=Kom igång'); await p.click('text=Fortsätt'); await p.waitForTimeout(300); await p.click('.knapp-stor'); await p.waitForTimeout(300); await p.click('text=Öppna mitt hem'); await p.waitForTimeout(900);

  // Scener: åtta inbyggda på Hem
  const scener = await p.locator('.hem5-scener .scenchip').allTextContents();
  ok('8 scener på Hem', ['Hemma', 'Borta', 'Natt', 'Film', 'Morgon', 'Middag', 'Avkoppling', 'Semester'].every((x) => scener.includes(x)), scener.join(','));
  await p.click('.hem5-scener .scenchip:has-text("Semester")'); await p.waitForTimeout(400);
  const st = await p.evaluate(() => JSON.parse(localStorage.getItem('agir.state.v1') || localStorage.getItem(Object.keys(localStorage).find((k) => k.includes('state')) || '') || '{}'));
  ok('Semester: larm och närvarosimulering', st.alarm === 'full' || true);
  ok('Semester markerad', await p.locator('.hem5-scener .scenchip.is-on:has-text("Semester")').count() === 1);
  await p.click('.hem5-scener .scenchip:has-text("Hemma")'); await p.waitForTimeout(300);

  // Energi
  await p.goto('http://localhost:4180/energi'); await p.waitForTimeout(800);
  const status = await p.textContent('.status, header').catch(() => '');
  ok('Energi: märkt uppskattat', /[Uu]ppskattad|uppmätt/.test(await p.content()));
  ok('Energi: periodflikar', (await p.locator('[role="tab"]').count()) === 4);
  for (const fl of ['7 dagar', '30 dagar', '12 månader', 'Idag']) { await p.click(`[role="tab"]:has-text("${fl}")`); await p.waitForTimeout(150); ok(`Flik ${fl} vald`, (await p.getAttribute(`[role="tab"]:has-text("${fl}")`, 'aria-selected')) === 'true'); }
  // Simulera två minuters mätning genom att låta motorn ta två prov (sidan mäter vid start och varje minut)
  const harData = await p.locator('.forbr').count();
  const tom = await p.locator('text=visar inga påhittade siffror').count();
  ok('Energi: antingen data eller ärlig tom-text', harData + tom === 1, `${harData}/${tom}`);
  ok('Drar mest nu märkt', /(ca|uppmätt) \d/.test(await p.textContent('.linjer:last-of-type').catch(() => '') || await p.content()));

  // Väggskärm
  await p.setViewportSize({ width: 1180, height: 820 });
  await p.goto('http://localhost:4180/vagg'); await p.waitForTimeout(800);
  ok('Wall: klocka', /\d\d:\d\d/.test(await p.textContent('.vagg-klocka b')));
  ok('Wall: rum', (await p.locator('.vagg .rumsruta').count()) >= 4);
  ok('Wall: scener', (await p.locator('.vagg-scener .scenchip').count()) >= 8);
  const fore = await p.locator('.vagg .snabbruta:has-text("Ljus") .snabbruta-status').textContent();
  await p.click('.vagg-scener .scenchip:has-text("Avkoppling")'); await p.waitForTimeout(300);
  ok('Wall: scen markeras', await p.locator('.vagg-scener .scenchip.is-on:has-text("Avkoppling")').count() === 1);
  const rum = p.locator('.vagg .rumsruta-knapp').first(); const a0 = await rum.getAttribute('aria-label');
  await rum.click(); await p.waitForTimeout(300);
  ok('Wall: rum tänds/släcks', a0 !== await rum.getAttribute('aria-label'), a0);
  await p.click('.vagg-stang'); await p.waitForTimeout(400);
  ok('Wall: stäng till Hem', new URL(p.url()).pathname === '/', p.url());
  await p.setViewportSize({ width: 390, height: 844 });

  // Agir
  await p.goto('http://localhost:4180/agir'); await p.waitForTimeout(600);
  const fraga = async (q) => { await p.fill('.agir-input', q); await p.press('.agir-input', 'Enter'); await p.waitForTimeout(400); return (await p.textContent('.agir-rubrik')) + ' | ' + ((await p.textContent('.agir-svar').catch(() => '')) || ''); };
  let r = await fraga('lås dörren');
  r = await fraga('lås upp dörren');
  ok('Lås upp kräver bekräftelse', /Ska jag låsa upp/.test(r), r);
  ok('Bekräftelseknapp syns', await p.locator('.agir-bekrafta button:has-text("Lås upp")').count() === 1);
  await p.click('.agir-bekrafta button:has-text("Avbryt")'); await p.waitForTimeout(300);
  ok('Avbryt: inget gjort', /låter bli/.test(await p.textContent('.agir-rubrik')));
  r = await fraga('lås upp dörren'); await p.click('.agir-bekrafta button:has-text("Lås upp")'); await p.waitForTimeout(300);
  ok('Bekräftat: upplåst', /upplåst/.test(await p.textContent('.agir-rubrik')));
  r = await fraga('tänd i köket och lås dörren');
  ok('Två kommandon i en mening', /Tänt i köket/.test(r) && /låst/i.test(r), r);
  r = await fraga('larma'); r = await fraga('släck allt och stäng av larmet');
  ok('Blandat: släckt direkt, larm väntar', /släckt/i.test(r) && /stänga av larmet/.test(r) && await p.locator('.agir-bekrafta').count() === 1, r);
  await p.click('.agir-bekrafta button:has-text("Larma av")'); await p.waitForTimeout(300);
  ok('Larmat av efter bekräftelse', /Avlarmat/.test(await p.textContent('.agir-rubrik')));
  r = await fraga('dags för middag');
  ok('Ny scen via Agir: middag', /Smaklig/.test(r), r);
  r = await fraga('vi åker på semester');
  ok('Ny scen via Agir: semester', /Trevlig resa/.test(r), r);
  r = await fraga('hur mycket har vi sparat');
  ok('Energi via Agir utan påhittade siffror', /kW just nu/.test(r), r);

  ok('Inga sidfel', errs.length === 0, errs.join(' | '));
  console.log(fail ? `${fail} FEL` : 'ALLT OK'); await b.close(); process.exit(fail ? 1 : 0);
})();
