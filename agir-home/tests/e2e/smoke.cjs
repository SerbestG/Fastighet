// Röktest: varje sida, varje knapp. Fångar krascher, konsolfel och tomma sidor.
const { chromium, devices } = require('playwright');
const ROUTES = ['/', '/kontroller', '/ljus', '/huset', '/klimat', '/energi', '/sakerhet', '/meny', '/agir', '/automation', '/automationer', '/hushallet', '/installningar', '/handelser', '/lagg-till', '/enheter', '/rum?id=kok', '/rum?id=sov', '/scener', '/scen', '/schema', '/schema-ny', '/knappar', '/konto', '/kamera', '/kamerahandelser', '/anslut', '/sortiment', '/integritet', '/vagg'];
const SKIP = /Logga ut|Lämna hushållet|Återställ|Börja om|Nollställ|Koppla från|Ta bort|Radera|Skicka förfrågan|Sluta sända|Börja sända|Ring på/i;
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'], permissions: ['camera', 'microphone'] });
  const p = await ctx.newPage();
  p.on('close', () => console.log('\nSIDAN STÄNGDES vid', var_));
  p.on('popup', (pp) => { console.log('\npopup från', var_); void pp.close(); });
  const fel = [];
  let var_ = '';
  p.on('pageerror', (e) => fel.push(`${var_} · pageerror · ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|supabase|elprisetjustnu|open-meteo/i.test(m.text())) fel.push(`${var_} · console · ${m.text().slice(0, 160)}`); });
  await p.goto('http://localhost:4180/'); await p.evaluate(() => { localStorage.clear(); localStorage.setItem('agir.app.v2', JSON.stringify({ onboarded: true, ownerName: 'Test' })); });
  let knappar = 0;
  for (const r of ROUTES) {
    var_ = r; process.stdout.write(r + ' ');
    await p.goto('http://localhost:4180' + r); await p.waitForTimeout(700);
    const text = (await p.locator('body').innerText()).trim();
    if (text.length < 20) fel.push(`${r} · tom sida`);
    const n = await p.locator('button:visible').count();
    for (let i = 0; i < Math.min(n, 40); i++) {
      // Sidan kan ha bytt steg: hoppa över knappar som inte längre finns i stället för att vänta.
      if (i >= await p.locator('button:visible').count()) break;
      const btn = p.locator('button:visible').nth(i);
      const label = ((await btn.getAttribute('aria-label', { timeout: 500 }).catch(() => '')) || (await btn.innerText({ timeout: 500 }).catch(() => ''))).trim();
      if (!label || SKIP.test(label)) continue;
      if (await btn.isDisabled({ timeout: 500 }).catch(() => true)) continue;
      await btn.click({ timeout: 1500 }).catch(() => {});
      knappar++;
      await p.waitForTimeout(150);
      // tillbaka till sidan om knappen navigerade bort
      if (!p.url().includes(r.split('?')[0]) || r === '/') { await p.goto('http://localhost:4180' + r).catch(() => {}); await p.waitForTimeout(300); }
      await p.keyboard.press('Escape').catch(() => {});
    }
  }
  console.log(`Sidor: ${ROUTES.length} · knapptryck: ${knappar}`);
  console.log(fel.length ? 'FEL:\n' + [...new Set(fel)].join('\n') : 'Inga fel');
  await b.close();
})();
