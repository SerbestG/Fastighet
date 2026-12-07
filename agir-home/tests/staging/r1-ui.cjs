// Agir Home R1 · UI test of the real web app (staging build) against STAGING, with the real hub + mock Home Assistant.
//   vite build --mode staging → served at APP (default http://localhost:4174)
//   STAGING_URL=… STAGING_KEY=… STAGING_PW=… MOCK_HA=http://127.0.0.1:8899 node tests/staging/r1-ui.cjs
const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');

const APP = process.env.APP ?? 'http://localhost:4174', HA = process.env.MOCK_HA ?? 'http://127.0.0.1:8899';
const URL_ = process.env.STAGING_URL, KEY = process.env.STAGING_KEY, PW = process.env.STAGING_PW, SHOTS = process.env.SHOTS ?? '/tmp';
if (!URL_ || URL_.includes('owbfmtzlcbezfhpheyje')) throw new Error('STAGING_URL required (never production)');
const H1 = 'c1000000-0000-4000-8000-000000000001';
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'PASS ' : 'FAIL '} ${name}${cond ? '' : '  ' + JSON.stringify(detail ?? null).slice(0, 300)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const haCalls = async () => (await fetch(`${HA}/__calls`)).json();
async function until(fn, ms = 20000) { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await sleep(500); } return v; }

async function db() {
  const c = createClient(URL_, KEY, { auth: { persistSession: false } });
  await c.auth.signInWithPassword({ email: 'r1-owner@example.com', password: PW });
  return c;
}
async function openApp(browser, email) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  // Every toast the app shows is recorded, so a missing dialog can be explained.
  await ctx.addInitScript(() => { window.__toasts = []; new MutationObserver(() => { for (const t of document.querySelectorAll('.toast')) { const x = t.textContent; if (window.__toasts[window.__toasts.length - 1] !== x) window.__toasts.push(x); } }).observe(document, { subtree: true, childList: true, characterData: true }); });
  const p = await ctx.newPage();
  const hosts = new Set(); p.on('request', (r) => { try { hosts.add(new URL(r.url()).host); } catch { /* */ } });
  await p.goto(`${APP}/`);
  await p.fill('input[placeholder="Förnamn"]', 'Test');
  for (let i = 0; i < 6 && p.url().includes('valkommen'); i++) { await p.locator('button.knapp-stor').first().click().catch(() => {}); await p.waitForTimeout(700); }
  await p.goto(`${APP}/konto`);
  await p.fill('#epost', email); await p.fill('#losen', PW); await p.click('button[type=submit]');
  await p.waitForSelector('text=R1 Staging Hem', { timeout: 15000 });
  await p.goto(`${APP}/`); await p.waitForTimeout(3500);
  return { p, ctx, hosts };
}
const door = (p) => p.locator('button[aria-label^="Ytterdörren"]');
const alarmBtn = (p) => p.locator('button[aria-label^="Larmet"]');

(async () => {
  const c = await db();
  const browser = await chromium.launch();
  // Start state: door locked (confirmed by the lock through the hub), alarm fully armed.
  const k1Last = async () => { const { data } = await c.from('device_state').select('state,confirmed,requested').eq('household_id', H1).eq('device_id', 'k1').maybeSingle(); return data?.confirmed && data.state?.on === true && !data.requested; };
  if (!(await k1Last())) {
    await c.rpc('command_device', { p_household: H1, p_device: 'k1', p_patch: { on: true }, p_idempotency_key: null, p_channel: 'app', p_confirmation: null, p_client: 'ui-test' });
    if (!(await until(k1Last, 30000))) throw new Error('setup: the door could not be locked through the hub (is the staging hub running?)');
  }
  await c.rpc('set_alarm_mode', { p_household: H1, p_mode: 'full', p_idempotency_key: null, p_channel: 'app', p_confirmation: null, p_client: 'ui-test' });

  // ---- Owner --------------------------------------------------------------------------------------------
  const o = await openApp(browser, 'r1-owner@example.com');
  // Exact match: "Ytterdörren är olåst." must not pass.
  const l1 = await door(o.p).getAttribute('aria-label');
  const { data: k1 } = await c.from('device_state').select('state,confirmed,source,updated_at').eq('household_id', H1).eq('device_id', 'k1').maybeSingle();
  check('U1 owner sees the hub-confirmed door state (locked)', /^Ytterdörren är låst\./.test(l1) && k1?.state?.on === true, { label: l1, cloud: k1 });
  let n0 = (await haCalls()).length;
  await door(o.p).click();
  const dlg = o.p.locator('[role=dialog]');
  // The app first fetches the lock's latest confirmed state, then asks.
  const u2 = await until(() => dlg.isVisible(), 5000);
  check('U2 tapping the door asks for confirmation before unlocking', u2 && /Lås upp/.test(await dlg.innerText()),
    { toasts: await o.p.evaluate(() => window.__toasts), label: await door(o.p).getAttribute('aria-label') });
  if (!u2) await o.p.screenshot({ path: `${SHOTS}/ui-u2-fail-${Date.now()}.png` });
  await o.p.screenshot({ path: `${SHOTS}/ui-unlock-confirm.png` });
  if (u2) await dlg.locator('text=Avbryt').click();
  await sleep(5000);
  check('U3 cancelling sends nothing to the house', (await haCalls()).length === n0);
  await door(o.p).click();
  await dlg.locator('button.knapp-fylld').click();
  const unlocked = await until(async () => (await haCalls()).slice(n0).find((x) => x.service === 'unlock'));
  check('U4 confirming unlocks the real door through server → hub → Home Assistant', !!unlocked, await haCalls());
  const st = await until(async () => { const { data } = await c.from('device_state').select('state,confirmed').eq('household_id', H1).eq('device_id', 'k1').maybeSingle(); return data?.confirmed && data.state?.on === false ? data : null; });
  check('U5 the door is confirmed unlocked in the cloud', !!st, st);
  // Exact match: the pending label "Ytterdörren låses upp. … Tryck för att låsa" must not pass as unlocked.
  const lbl = await until(async () => { const l = await door(o.p).getAttribute('aria-label'); return /^Ytterdörren är olåst\./.test(l) ? l : null; }, 10000);
  check('U6 the app shows the door unlocked', !!lbl, await door(o.p).getAttribute('aria-label'));
  await door(o.p).click();
  await sleep(1500);
  check('U7 locking needs no confirmation dialog', !(await dlg.isVisible()));
  const locked = await until(async () => (await haCalls()).slice(n0).find((x) => x.service === 'lock'));
  check('U8 locking reaches Home Assistant', !!locked);

  await alarmBtn(o.p).click();
  check('U9 turning off the alarm asks for confirmation', await dlg.isVisible() && /larmet/i.test(await dlg.innerText()));
  await dlg.locator('button.knapp-fylld').click();
  const off = await until(async () => { const { data } = await c.from('household_state').select('data').eq('household_id', H1).single(); return data?.data?.alarm === 'off'; }, 10000);
  check('U10 confirmed disarm is applied by the server', off);
  await alarmBtn(o.p).click(); await sleep(300);
  check('U11 arming needs no confirmation', !(await dlg.isVisible()));
  const armed = await until(async () => { const { data } = await c.from('household_state').select('data').eq('household_id', H1).single(); return data?.data?.alarm && data.data.alarm !== 'off'; }, 10000);
  check('U12 arming from the app is applied', armed);
  check('U13 the app only talks to staging', ![...o.hosts].some((h) => h.includes('owbfmtzlcbezfhpheyje')) && [...o.hosts].some((h) => h.includes('tsamgmiwvdcvwpdetexo')), [...o.hosts]);

  // ---- Guest (light only) ------------------------------------------------------------------------------
  await c.rpc('set_alarm_mode', { p_household: H1, p_mode: 'full', p_idempotency_key: null, p_channel: 'app', p_confirmation: null, p_client: 'ui-test' });
  const g = await openApp(browser, 'r1-guest@example.com');
  n0 = (await haCalls()).length;
  const { count: c0 } = await c.from('device_commands').select('id', { count: 'exact', head: true }).eq('household_id', H1).eq('device_id', 'k1');
  if (await door(g.p).count()) {
    await door(g.p).click(); await sleep(1500);
    if (await g.p.locator('[role=dialog]').isVisible()) await g.p.locator('[role=dialog] button.knapp-fylld').click();
  }
  await sleep(6000);
  const { count: c1 } = await c.from('device_commands').select('id', { count: 'exact', head: true }).eq('household_id', H1).eq('device_id', 'k1');
  check('U14 a guest cannot unlock from the app: no command, nothing reaches the house', c1 === c0 && !(await haCalls()).slice(n0).some((x) => x.service === 'unlock'), { c0, c1 });
  await g.p.screenshot({ path: `${SHOTS}/ui-guest-door.png` });
  if (await alarmBtn(g.p).count()) {
    await alarmBtn(g.p).click(); await sleep(300);
    if (await g.p.locator('[role=dialog]').isVisible()) await g.p.locator('[role=dialog] button.knapp-fylld').click();
  }
  await sleep(3000);
  const { data: hs } = await c.from('household_state').select('data').eq('household_id', H1).single();
  check('U15 a guest cannot disarm from the app', hs?.data?.alarm === 'full', hs?.data?.alarm);

  // Fresh installs that ran the welcome guide before signing in must not overwrite the household's settings.
  const { data: fin } = await c.from('household_state').select('data').eq('household_id', H1).single();
  const { data: reg } = await c.from('devices').select('device_id,ha_entity').eq('household_id', H1).not('ha_entity', 'is', null);
  check('U16 signing in on fresh phones keeps the household HA map and real-device registry', fin?.data?.haMap?.k1 === 'lock.front_door' && fin.data.haMap.l1 === 'light.kitchen' && (reg ?? []).length === 2, { haMap: fin?.data?.haMap, reg });

  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length} checks · ${results.length - failed} passed · ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
