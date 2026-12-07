// Agir Home R1 · release gate: lock-state display regression test (real web app on STAGING, real hub, mock Home Assistant).
// Two phones (owner + adult) that do NOT reach Home Assistant themselves; the hub is the only one that does.
// Covers: multiple phones on one lock, runner vs non-runner, concurrent lock/unlock, slow, failed and jammed locks,
// delayed / duplicated / out-of-order state reports, hub offline, unlock confirmation, no accidental unlock when locking.
//   APP=… STAGING_URL=… STAGING_KEY=… STAGING_PW=… STAGING_HUB_TOKEN=… MOCK_HA=http://127.0.0.1:8899 \
//   HUB_PID=<pid of the running staging hub> HUB_DIR=<dir with agir-hub.mjs> HUB_PIDFILE=<file> node tests/staging/r1-lock-ui.cjs
// The hub process gets the same environment as this test (AGIR_HUB_TOKEN, AGIR_CLOUD, HA_URL, HA_TOKEN, AGIR_HUB_NAME).
const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');
const { spawn } = require('node:child_process');
const fs = require('node:fs');

const APP = process.env.APP ?? 'http://localhost:4174', HA = process.env.MOCK_HA ?? 'http://127.0.0.1:8899';
const URL_ = process.env.STAGING_URL, KEY = process.env.STAGING_KEY, PW = process.env.STAGING_PW, HUB_TOKEN = process.env.STAGING_HUB_TOKEN;
if (!URL_ || URL_.includes('owbfmtzlcbezfhpheyje')) throw new Error('STAGING_URL required (never production)');
if (!process.env.AGIR_CLOUD || process.env.AGIR_CLOUD.includes('owbfmtzlcbezfhpheyje')) throw new Error('AGIR_CLOUD must point at staging');
const H1 = 'c1000000-0000-4000-8000-000000000001';
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'PASS ' : 'FAIL '} ${name}${cond ? '' : '  ' + JSON.stringify(detail ?? null).slice(0, 400)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (path, b) => fetch(`${HA}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const haCalls = async () => (await fetch(`${HA}/__calls`)).json();
async function until(fn, ms = 20000, step = 300) { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await sleep(step); } return v; }
/** Samples fn every 200 ms for ms; returns every value seen (to prove a wrong state was NEVER shown). */
async function watch(fn, ms) { const seen = []; const t = Date.now(); while (Date.now() - t < ms) { seen.push(await fn()); await sleep(200); } return seen; }

const LOCKED = /^Ytterdörren är låst\./, UNLOCKED = /^Ytterdörren är olåst\./;
const PENDING_UNLOCK = /^Ytterdörren låses upp\./, PENDING_LOCK = /^Ytterdörren låses\./, OFFLINE = /^Ingen kontakt med ytterdörren/;

let c;
const k1 = async () => (await c.from('device_state').select('state,confirmed,source,requested,last_error,last_command_id,updated_at').eq('household_id', H1).eq('device_id', 'k1').maybeSingle()).data;
const commandsFor = async () => (await c.from('device_commands').select('id,patch,status,created_by,created_at').eq('household_id', H1).eq('device_id', 'k1').order('id', { ascending: false }).limit(50)).data ?? [];

async function openApp(browser, email) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const p = await ctx.newPage();
  const reports = [];
  p.on('request', (r) => { if (r.url().includes('/rpc/report_device_state')) reports.push(r.postData() ?? ''); });
  await p.goto(`${APP}/`);
  await p.fill('input[placeholder="Förnamn"]', 'Test');
  for (let i = 0; i < 6 && p.url().includes('valkommen'); i++) { await p.locator('button.knapp-stor').first().click().catch(() => {}); await p.waitForTimeout(700); }
  await p.goto(`${APP}/konto`);
  await p.fill('#epost', email); await p.fill('#losen', PW); await p.click('button[type=submit]');
  await p.waitForSelector('text=R1 Staging Hem', { timeout: 15000 });
  await p.goto(`${APP}/`); await p.waitForTimeout(3500);
  return { p, ctx, reports };
}
const door = (p) => p.locator('button.snabbruta[aria-label*="tterdörr"]').first();
const label = async (o) => (await door(o.p).getAttribute('aria-label')) ?? '';
const dialogOpen = async (o) => o.p.locator('[role=dialog]').isVisible();
async function confirmDialog(o) { await o.p.locator('[role=dialog] button.knapp-fylld').click(); }

/** Drives the real lock to a known confirmed state through the server (as the owner), then waits for both phones. */
async function setDoor(locked, phones) {
  const cur = await k1();
  if (cur?.confirmed && cur.state?.on === locked && !cur.requested) return;
  const patch = { on: locked };
  let conf = null;
  if (!locked) { const { data } = await c.rpc('request_confirmation', { p_household: H1, p_device: 'k1', p_patch: patch, p_channel: 'app' }); conf = data?.confirmation_id ?? null; }
  await c.rpc('command_device', { p_household: H1, p_device: 'k1', p_patch: patch, p_idempotency_key: `lockui-${Date.now()}-${Math.random().toString(36).slice(2)}`, p_channel: 'app', p_confirmation: conf, p_client: 'lock-ui' });
  await until(async () => { const r = await k1(); return r?.confirmed && r.state?.on === locked && !r.requested; }, 20000);
  for (const o of phones) await until(async () => (locked ? LOCKED : UNLOCKED).test(await label(o)), 15000);
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Stop the hub and make sure it is really gone (a wrong pid would leave it running and make LK22–LK24 meaningless). */
async function stopHub() {
  const pid = Number(fs.readFileSync(process.env.HUB_PIDFILE, 'utf8'));
  if (!alive(pid)) throw new Error(`stopHub: no hub process with pid ${pid}`);
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 20 && alive(pid); i++) await sleep(250);
  if (alive(pid)) throw new Error(`stopHub: hub ${pid} did not stop`);
}
function startHub() {
  const out = fs.openSync(`${process.env.HUB_DIR}/hub-lockui.log`, 'a');
  const h = spawn('node', ['agir-hub.mjs'], { cwd: process.env.HUB_DIR, env: process.env, detached: true, stdio: ['ignore', out, out] });
  h.unref();
  fs.writeFileSync(process.env.HUB_PIDFILE, String(h.pid));
}

(async () => {
  c = createClient(URL_, KEY, { auth: { persistSession: false } });
  await c.auth.signInWithPassword({ email: 'r1-owner@example.com', password: PW });
  const t0 = new Date().toISOString();
  await post('/__delay', { ms: 0 }); await post('/__fail', { service: null }); await post('/__jam', { service: null });
  // The alarm is off so that the adult may unlock too (unlocking while armed needs the alarm permission).
  await c.rpc('set_alarm_mode', { p_household: H1, p_mode: 'off', p_idempotency_key: null, p_channel: 'app', p_confirmation: null, p_client: 'lock-ui' });
  const browser = await chromium.launch();
  const O = await openApp(browser, 'r1-owner@example.com');
  const A = await openApp(browser, 'r1-adult@example.com');
  const both = [O, A];
  try {
    await setDoor(true, both);
    const k = await k1();
    check('LK1 two phones show the same hub-confirmed lock state (locked)', LOCKED.test(await label(O)) && LOCKED.test(await label(A)) && k.confirmed && k.source === 'hub',
      { O: await label(O), A: await label(A), k });

    // ---- Slow lock: unlocking takes 5 s in Home Assistant ------------------------------------------------
    await post('/__delay', { ms: 5000 });
    let n0 = (await haCalls()).length;
    await door(O.p).click();
    // The app first fetches the lock's latest confirmed state, then asks.
    check('LK2 unlocking asks for confirmation first', await until(() => dialogOpen(O), 5000, 100) && /Lås upp/.test(await O.p.locator('[role=dialog]').innerText()));
    await confirmDialog(O);
    const seenO = await watch(() => label(O), 3500), seenA = await watch(() => label(A), 1500);
    check('LK3 while the lock is still moving, the phone that asked shows "låses upp" and never "olåst"',
      seenO.some((l) => PENDING_UNLOCK.test(l)) && !seenO.some((l) => UNLOCKED.test(l)), [...new Set(seenO)]);
    check('LK4 the other phone never shows the door unlocked before the lock confirms', !seenA.some((l) => UNLOCKED.test(l)), [...new Set(seenA)]);
    const mid = await k1();
    check('LK5 the cloud keeps the confirmed state locked and the unlock only as requested', mid.state?.on === true && mid.confirmed && mid.requested?.on === false, mid);
    const both1 = await until(async () => UNLOCKED.test(await label(O)) && UNLOCKED.test(await label(A)), 15000);
    check('LK6 once the lock reports unlocked, both phones show it', both1, { O: await label(O), A: await label(A) });
    check('LK7 exactly one unlock reached Home Assistant', (await haCalls()).slice(n0).filter((x) => x.service === 'unlock').length === 1, (await haCalls()).slice(n0));

    // ---- Locking: never needs confirmation, never shows locked early, cannot turn into an unlock -------------
    n0 = (await haCalls()).length;
    const cmd0 = (await commandsFor()).length;
    await door(A.p).click(); await sleep(1500);
    check('LK8 locking from the other phone asks nothing', !(await dialogOpen(A)));
    const seenA2 = await watch(() => label(A), 2000);
    check('LK9 while locking, the phone shows "låses" and never "låst" early', seenA2.some((l) => PENDING_LOCK.test(l)) && !seenA2.some((l) => LOCKED.test(l)), [...new Set(seenA2)]);
    await door(A.p).click(); await sleep(1500); // a second, impatient tap while the lock is still moving
    check('LK10 a second tap while locking does not open an unlock confirmation', !(await dialogOpen(A)));
    await until(async () => LOCKED.test(await label(A)) && LOCKED.test(await label(O)), 15000);
    const calls2 = (await haCalls()).slice(n0);
    check('LK11 the impatient double tap sent no unlock and at most one extra lock', !calls2.some((x) => x.service === 'unlock') && (await commandsFor()).length - cmd0 <= 1 && calls2.filter((x) => x.service === 'lock').length >= 1, { calls2, cmds: (await commandsFor()).length - cmd0 });
    check('LK12 both phones end locked, as the lock reported', LOCKED.test(await label(A)) && LOCKED.test(await label(O)), { O: await label(O), A: await label(A) });

    // ---- Concurrent: one phone unlocks while the other locks ------------------------------------------------
    await post('/__delay', { ms: 3000 });
    n0 = (await haCalls()).length;
    await door(O.p).click(); await until(() => dialogOpen(O), 5000, 100); await confirmDialog(O);
    await until(async () => PENDING_UNLOCK.test(await label(A)) || UNLOCKED.test(await label(A)), 4000, 150);
    const aBefore = await label(A);
    await door(A.p).click(); await sleep(1500);
    check('LK13 concurrent: the second phone\'s tap is a lock, never an unlock dialog', !(await dialogOpen(A)), aBefore);
    await sleep(9000);
    const fin = await k1();
    const lo = await label(O), la = await label(A);
    const want = fin.state?.on ? LOCKED : UNLOCKED;
    check('LK14 concurrent: after both commands, both phones agree with the lock\'s confirmed state', fin.confirmed && !fin.requested && want.test(lo) && want.test(la), { fin, lo, la });
    const cs = (await haCalls()).slice(n0).map((x) => x.service);
    check('LK15 concurrent: Home Assistant got the commands in order (unlock, then lock)', cs.indexOf('unlock') >= 0 && cs.lastIndexOf('lock') > cs.indexOf('unlock'), cs);
    await post('/__delay', { ms: 0 });

    // ---- Failed command: the lock refuses (error in Home Assistant) ---------------------------------------
    await setDoor(false, both);
    await post('/__fail', { service: 'lock.lock' });
    await door(A.p).click(); await sleep(300);
    const seenFail = await watch(() => label(A), 4000);
    check('LK16 a failing lock is never shown as locked', !seenFail.some((l) => LOCKED.test(l)), [...new Set(seenFail)]);
    const back = await until(async () => UNLOCKED.test(await label(A)), 15000);
    const kf = await k1();
    check('LK17 after the failure the phone shows the confirmed state again (unlocked) and the request is cleared', back && !kf.requested && kf.last_error && kf.state?.on === false, { label: await label(A), kf });
    await post('/__fail', { service: null });

    // ---- Jammed lock: the call succeeds but the bolt never moves ------------------------------------------
    await post('/__jam', { service: 'lock.lock' });
    await door(O.p).click(); await sleep(300);
    const seenJam = await watch(() => label(O), 6000);
    check('LK18 a jammed lock (call ok, state unchanged) is shown as "låses", never as locked', seenJam.some((l) => PENDING_LOCK.test(l)) && !seenJam.some((l) => LOCKED.test(l)), [...new Set(seenJam)]);
    await post('/__jam', { service: null });
    // Someone locks it with the key: the lock itself reports it.
    await post('/__set', { entity_id: 'lock.front_door', state: 'locked' });
    check('LK19 a change at the door itself (key) reaches both phones', await until(async () => LOCKED.test(await label(O)) && LOCKED.test(await label(A)), 15000), { O: await label(O), A: await label(A) });

    // ---- Delayed, duplicated and out-of-order reports ----------------------------------------------------
    await post('/__set', { entity_id: 'lock.front_door', state: 'unlocked' });
    await until(async () => UNLOCKED.test(await label(O)) && UNLOCKED.test(await label(A)), 15000);
    const now = await k1();
    const hubPost = (rows) => fetch(`${process.env.AGIR_CLOUD}/agir-hub`, { method: 'POST', headers: { 'x-agir-hub': HUB_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'states', rows }) }).then((r) => r.json());
    // Both reports must really reach the server (as the hub), otherwise LK20/LK21 would pass without testing anything.
    const stale = await hubPost([{ device_id: 'k1', state: { on: true, value: 0, changedAt: now.state.changedAt - 60000 } }]); // delayed, older
    const dup = await hubPost([{ device_id: 'k1', state: now.state }]); // duplicate of the current one
    if (!stale?.ok || !dup?.ok) throw new Error(`stale/duplicate hub reports were not accepted by the server: ${JSON.stringify({ stale, dup })}`);
    const seenStale = [...await watch(() => label(O), 3000), ...await watch(() => label(A), 1000)];
    const ks = await k1();
    check('LK20 a delayed (older) "locked" report does not change the cloud state', ks.state?.on === false && ks.state.changedAt === now.state.changedAt, ks);
    check('LK21 neither phone ever shows the stale "locked" state; a duplicate report changes nothing', !seenStale.some((l) => LOCKED.test(l)) && seenStale.every((l) => UNLOCKED.test(l)), [...new Set(seenStale)]);

    // ---- Hub offline ------------------------------------------------------------------------------------------
    await stopHub();
    const off = await until(async () => OFFLINE.test(await label(O)) && OFFLINE.test(await label(A)), 20000);
    check('LK22 with the hub offline both phones say "Ingen kontakt" instead of a state', off, { O: await label(O), A: await label(A) });
    n0 = (await haCalls()).length;
    await door(O.p).click(); await sleep(1500);
    check('LK23 hub offline: tapping the door never asks to unlock (it can only lock)', !(await dialogOpen(O)));
    startHub();
    const onl = await until(async () => LOCKED.test(await label(O)) && LOCKED.test(await label(A)), 40000);
    const callsOff = (await haCalls()).slice(n0);
    check('LK24 when the hub is back the queued lock is executed and both phones show the confirmed state', onl && callsOff.some((x) => x.service === 'lock') && !callsOff.some((x) => x.service === 'unlock'), { O: await label(O), A: await label(A), callsOff });

    // ---- Non-runner phones never report the lock ------------------------------------------------------------
    const rep = [...O.reports, ...A.reports].filter((b) => b.includes('"k1"'));
    const { data: ev } = await c.from('security_events').select('kind,detail,at').eq('household_id', H1).eq('kind', 'state_report_rejected').gte('at', t0);
    check('LK25 neither phone (not the runner) sent a lock-state report, and none was rejected', rep.length === 0 && !(ev ?? []).some((e) => JSON.stringify(e.detail).includes('"k1"')), { rep: rep.slice(0, 2), ev });
    await O.p.screenshot({ path: `${process.env.SHOTS ?? '/tmp'}/lock-ui-owner.png` });
  } finally {
    await post('/__delay', { ms: 0 }); await post('/__fail', { service: null }); await post('/__jam', { service: null });
    await browser.close();
  }
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length} checks · ${results.length - failed} passed · ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); post('/__delay', { ms: 0 }).catch(() => {}); process.exit(1); });
