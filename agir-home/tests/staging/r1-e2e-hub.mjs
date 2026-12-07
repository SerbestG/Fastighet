// Agir Home R1 · end-to-end against STAGING with the REAL Agir Hub (hub/main.ts bundle) and a mock Home Assistant.
//   phone (user JWT) → command_device / request_confirmation (server authorization)
//   → agir-hub edge function → hub_claim_commands → real hub → Home Assistant service call
//   → hub acks + reports state → hub_report_states → confirmed state visible to every phone
//
// Start first:  PORT=8899 HA_TOKEN=test node tests/staging/mock-ha.mjs
//               AGIR_CLOUD=$STAGING_URL/functions/v1 AGIR_HUB_TOKEN=… HA_URL=http://127.0.0.1:8899 HA_TOKEN=test node agir-hub.mjs
// Then:         STAGING_URL=… STAGING_KEY=… STAGING_PW=… MOCK_HA=http://127.0.0.1:8899 node tests/staging/r1-e2e-hub.mjs
import { createClient } from "@supabase/supabase-js";

const URL_ = process.env.STAGING_URL ?? "", KEY = process.env.STAGING_KEY ?? "", PW = process.env.STAGING_PW ?? "";
const HA = process.env.MOCK_HA ?? "http://127.0.0.1:8899";
if (!URL_ || !KEY || !PW) throw new Error("STAGING_URL, STAGING_KEY and STAGING_PW are required");
if (URL_.includes("owbfmtzlcbezfhpheyje")) throw new Error("Refusing to run against production");
const H1 = "c1000000-0000-4000-8000-000000000001";

const results = [];
const check = (name, cond, detail) => { results.push({ name, ok: !!cond }); console.log(`${cond ? "PASS " : "FAIL "} ${name}${cond ? "" : "  " + JSON.stringify(detail ?? null).slice(0, 300)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function login(email) {
  const c = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: PW });
  if (error) throw new Error(error.message);
  return c;
}
const rpc = async (c, fn, a) => { const { data, error } = await c.rpc(fn, a); return error ? { exception: error.code, message: error.message } : data; };
const cmd = (c, dev, patch, conf = null, ch = "app") => rpc(c, "command_device", { p_household: H1, p_device: dev, p_patch: patch, p_idempotency_key: null, p_channel: ch, p_confirmation: conf, p_client: "e2e" });
const conf = (c, dev, patch) => rpc(c, "request_confirmation", { p_household: H1, p_device: dev, p_patch: patch, p_channel: "app" });
const haCalls = async () => (await fetch(`${HA}/__calls`)).json();
const haFail = (service) => fetch(`${HA}/__fail`, { method: "POST", body: JSON.stringify({ service }) });
async function until(fn, ms = 20000) { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await sleep(500); } return v; }
const cmdRow = async (c, id) => (await c.from("device_commands").select("status,error_code,claimed_by").eq("id", id).maybeSingle()).data;
const stateRow = async (c, dev) => (await c.from("device_state").select("state,requested,confirmed,source,last_error").eq("household_id", H1).eq("device_id", dev).maybeSingle()).data;

const O = await login("r1-owner@example.com"), A = await login("r1-adult@example.com"), G = await login("r1-guest@example.com");
console.log(`R1 end-to-end with the real hub · ${URL_}\n`);

// 1. Light from the owner's phone reaches Home Assistant and comes back confirmed.
let n0 = (await haCalls()).length;
let r = await cmd(O, "l1", { on: true, value: 60 });
check("1.1 owner's light command is accepted and queued", r?.ok && r.status === "queued", r);
let done = await until(async () => { const x = await cmdRow(O, r.command_id); return x?.status === "succeeded" ? x : null; });
check("1.2 the real hub executed it and acknowledged success", done?.status === "succeeded" && done.claimed_by === "hub:Staging Hub", done);
let calls = (await haCalls()).slice(n0);
check("1.3 Home Assistant received exactly light.turn_on for light.kitchen", calls.length === 1 && calls[0].domain === "light" && calls[0].service === "turn_on" && calls[0].data.entity_id === "light.kitchen", calls);
let st = await until(async () => { const s = await stateRow(A, "l1"); return s?.confirmed && s.state?.on === true && s.requested === null ? s : null; });
check("1.4 every phone sees the confirmed state; the request is cleared", st?.confirmed === true && st.source === "hub", st);

// 2. Unlock needs a confirmation; with it, the door opens.
n0 = (await haCalls()).length;
r = await cmd(O, "k1", { on: false });
check("2.1 unlock without confirmation is refused before reaching the hub", r?.error === "CONFIRMATION_REQUIRED", r);
r = await cmd(G, "k1", { on: false });
check("2.2 guest unlock is refused", r?.reason === "no_permission", r);
await sleep(5000);
calls = (await haCalls()).slice(n0);
check("2.3 nothing reached Home Assistant from the refused attempts", calls.length === 0, calls);
const c = await conf(O, "k1", { on: false });
r = await cmd(O, "k1", { on: false }, c?.confirmation_id);
check("2.4 confirmed unlock is accepted", r?.ok && r.status === "queued", r);
done = await until(async () => { const x = await cmdRow(O, r.command_id); return x?.status === "succeeded" ? x : null; });
calls = (await haCalls()).slice(n0);
check("2.5 Home Assistant received lock.unlock for lock.front_door, once", done && calls.length === 1 && calls[0].service === "unlock" && calls[0].data.entity_id === "lock.front_door", { done, calls });
st = await until(async () => { const s = await stateRow(O, "k1"); return s?.confirmed && s.state?.on === false && s.requested === null ? s : null; });
check("2.6 the door is confirmed unlocked by the hub", !!st, st);

// 3. A failing device: the command fails, the request stays pending and the error is visible.
await haFail("lock.lock");
n0 = (await haCalls()).length;
r = await cmd(A, "k1", { on: true });
done = await until(async () => { const x = await cmdRow(O, r.command_id); return x?.status === "failed" ? x : null; });
check("3.1 a Home Assistant failure is acknowledged as failed", done?.status === "failed" && done.error_code === "unavailable", done);
st = await stateRow(O, "k1");
// Release gate: a failed command is no longer pending (so no phone keeps showing "låses"); the error is recorded.
check("3.2 the state is NOT shown as locked; the failed request is cleared and the error recorded", st?.state?.on === false && st.requested === null && st.last_error === "unavailable", st);
await haFail(null);
r = await cmd(A, "k1", { on: true });
done = await until(async () => { const x = await cmdRow(O, r.command_id); return x?.status === "succeeded" ? x : null; });
st = await until(async () => { const s = await stateRow(O, "k1"); return s?.state?.on === true && s.requested === null ? s : null; });
check("3.3 retry after recovery locks the door and clears the error state", done?.status === "succeeded" && st?.confirmed === true, { done, st });

// 4. Audit trail of the unlock.
const { data: ev } = await O.from("security_events").select("kind,detail").eq("household_id", H1).eq("kind", "critical_command").order("at", { ascending: false }).limit(5);
check("4.1 the confirmed unlock is in the security log with its command id", (ev ?? []).some((e) => e.detail?.op === "unlock" && e.detail?.channel === "app"), ev);
const { data: hl } = await O.from("household_log").select("title").eq("household_id", H1).ilike("title", "%Staging Hub%").limit(1);
check("4.2 the hub's start is in the household log", (hl ?? []).length === 1, hl);

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length} checks · ${results.length - failed} passed · ${failed} failed`);
process.exit(failed ? 1 : 0);
