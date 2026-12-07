// Agir Home R1 · integration tests against a REAL Supabase STAGING project (never production).
//
// Every call goes through the public API exactly like the app: Supabase Auth sign-in with a password, then
// PostgREST RPC / table calls with the user's JWT (RLS applies), and the agir-hub edge function with a hub key.
//
//   STAGING_URL=https://<staging-ref>.supabase.co STAGING_KEY=<publishable key> STAGING_PW=<test users' password> \
//   STAGING_HUB_TOKEN=<hub key of the test household> PHASE=m1|m2 HUB=1 SLOW=1 node tests/staging/r1-integration.mjs
//
// PHASE=m1: only migration 1 applied. Tests tagged 'm2' (enforcement) are EXPECTED to fail (old write paths still open).
// PHASE=m2: both migrations applied. Every test must pass.
// HUB=1:    the R1 agir-hub edge function is deployed on staging.  SLOW=1: include the 60 s expiry tests.
//
// Fixture (created by SQL on staging only): household H1 "R1 Staging Hem" with owner, adult, guest (light only),
// expired guest, adult without alarm permission; household H2 with another owner. In H1, k1 → lock.front_door and
// l1 → light.kitchen are real (HA-mapped); everything else is a demo device. The alarm starts fully armed.
import { createClient } from "@supabase/supabase-js";

const PROD_REF = "owbfmtzlcbezfhpheyje";
const URL_ = process.env.STAGING_URL ?? "";
const KEY = process.env.STAGING_KEY ?? "";
const PW = process.env.STAGING_PW ?? "";
const HUBTOKEN = process.env.STAGING_HUB_TOKEN ?? "";
const PHASE = process.env.PHASE ?? "m1";
const HUB = process.env.HUB === "1";
const SLOW = process.env.SLOW === "1";
if (!URL_ || !KEY || !PW) throw new Error("STAGING_URL, STAGING_KEY and STAGING_PW are required");
if (URL_.includes(PROD_REF) || KEY.includes(PROD_REF)) throw new Error("Refusing to run against production");

const H1 = "c1000000-0000-4000-8000-000000000001";
const H2 = "c2000000-0000-4000-8000-000000000002";
const EMAIL = {
  owner: "r1-owner@example.com", adult: "r1-adult@example.com", guest: "r1-guest@example.com",
  expired: "r1-expired@example.com", other: "r1-other-owner@example.com", nolarm: "r1-adult-nolarm@example.com",
};
const ID = {
  owner: "a0000000-0000-4000-8000-000000000001", adult: "a0000000-0000-4000-8000-000000000002",
  guest: "a0000000-0000-4000-8000-000000000003", nolarm: "a0000000-0000-4000-8000-000000000006",
};
const RUN = Date.now().toString(36);

const results = [];
function check(name, cond, detail, tag = "") {
  const ok = !!cond;
  const expectFail = tag === "m2" && PHASE === "m1";
  results.push({ name, ok, tag, expectFail, detail });
  const mark = ok ? (expectFail ? "XPASS" : "PASS ") : (expectFail ? "XFAIL" : "FAIL ");
  console.log(`${mark} ${tag ? `[${tag}] ` : ""}${name}${ok && !expectFail ? "" : "  " + JSON.stringify(detail ?? null).slice(0, 220)}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(who) {
  const c = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: EMAIL[who], password: PW });
  if (error) throw new Error(`sign-in ${who}: ${error.message}`);
  return c;
}
async function rpc(c, fn, args) {
  const { data, error } = await c.rpc(fn, args);
  return error ? { exception: error.code ?? "error", message: error.message } : data;
}
const cmd = (c, hh, dev, patch, o = {}) => rpc(c, "command_device", {
  p_household: hh, p_device: dev, p_patch: patch, p_idempotency_key: o.idem ?? null, p_channel: o.ch ?? "app",
  p_confirmation: o.conf ?? null, p_client: "staging-test" });
const conf = (c, hh, dev, patch, ch = "app") => rpc(c, "request_confirmation", { p_household: hh, p_device: dev, p_patch: patch, p_channel: ch });
const alarm = (c, hh, mode, o = {}) => rpc(c, "set_alarm_mode", {
  p_household: hh, p_mode: mode, p_idempotency_key: o.idem ?? null, p_channel: o.ch ?? "app", p_confirmation: o.conf ?? null, p_client: "staging-test" });
async function stateOf(c, hh) {
  const { data } = await c.from("household_state").select("data").eq("household_id", hh).maybeSingle();
  return data?.data ?? null;
}
async function devState(c, hh, dev) {
  const { data } = await c.from("device_state").select("*").eq("household_id", hh).eq("device_id", dev).maybeSingle();
  return data;
}
async function hub(method, body, token = HUBTOKEN) {
  const r = await fetch(`${URL_}/functions/v1/agir-hub`, {
    method, headers: { "x-agir-hub": token, "Content-Type": "application/json", apikey: KEY },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  let j = null; try { j = await r.json(); } catch { /* */ }
  return { status: r.status, body: j };
}
const denied = (r) => !!r && (r.exception !== undefined || r.ok === false);

const O = await login("owner"), A = await login("adult"), G = await login("guest"), X = await login("expired");
const Z = await login("other"), N = await login("nolarm");
const anon = createClient(URL_, KEY, { auth: { persistSession: false } });
console.log(`R1 staging integration · ${URL_} · phase ${PHASE} · hub ${HUB ? "on" : "off"} · run ${RUN}\n`);

// ---- A. Authentication and membership ------------------------------------------------------------------
{
  let r = await cmd(anon, H1, "l2", { on: true });
  check("A1 anonymous caller cannot command a device", denied(r), r);
  r = await cmd(X, H1, "l2", { on: true });
  check("A2 expired member is denied (not_member)", r?.reason === "not_member", r);
  r = await cmd(Z, H1, "l2", { on: true });
  check("A3 owner of another household is denied (not_member)", r?.reason === "not_member", r);
  const { data: zs } = await Z.from("household_state").select("household_id").eq("household_id", H1);
  check("A4 other household cannot read H1 settings (RLS)", (zs ?? []).length === 0, zs);
  const { data: zd } = await Z.from("devices").select("device_id").eq("household_id", H1);
  check("A5 other household cannot read H1 device registry (RLS)", (zd ?? []).length === 0, zd);
  const { data: gd } = await G.from("devices").select("device_id").eq("household_id", H1);
  check("A6 guest member can read the H1 device registry (21 devices)", (gd ?? []).length === 21, gd?.length);
  const { data: xd } = await X.from("devices").select("device_id").eq("household_id", H1);
  check("A7 expired member cannot read the registry", (xd ?? []).length === 0, xd?.length);
}

// ---- B. Normal device commands -------------------------------------------------------------------------
{
  let r = await cmd(O, H1, "l2", { on: true });
  check("B1 owner turns on a demo light: ok, simulated, succeeded", r?.ok && r.simulated === true && r.status === "succeeded", r);
  let s = await devState(O, H1, "l2");
  check("B2 demo device state is 'simulated', never confirmed", s?.source === "simulated" && s.confirmed === false && s.state?.on === true, s);
  const before = await devState(A, H1, "l1");
  r = await cmd(A, H1, "l1", { on: true });
  check("B3 adult turns on a real light: queued for the hub", r?.ok && r.status === "queued" && r.simulated === false, r);
  s = await devState(A, H1, "l1");
  // The request is recorded separately; the shown state stays whatever the hub last confirmed (or empty on a new row).
  check("B4 real device: requested state recorded, confirmed state untouched",
    JSON.stringify(s?.requested) === '{"on":true}' && s.last_command_id === r?.command_id &&
    JSON.stringify(s.state) === JSON.stringify(before?.state ?? {}) && s.confirmed === (before?.confirmed ?? false), { before, s });
  r = await cmd(G, H1, "h1", { value: 23 });
  check("B5 guest without heat permission cannot change heating", r?.reason === "no_permission", r);
  r = await cmd(G, H1, "l2", { on: false });
  check("B6 guest with light permission can switch a light", r?.ok === true, r);
  r = await cmd(O, H1, "l2", { evil: 1 });
  check("B7 unknown command fields are rejected (VALIDATION)", r?.error === "VALIDATION", r);
  r = await cmd(O, H1, "nope", { on: true });
  check("B8 unknown device is rejected (DEVICE_NOT_FOUND)", r?.error === "DEVICE_NOT_FOUND", r);
  r = await cmd(O, H1, "l2", { value: 99999 });
  check("B9 out-of-range value is rejected", r?.error === "VALIDATION", r);
}

// ---- C. Unlock confirmation ----------------------------------------------------------------------------
let unlockCmd = null;
{
  let r = await cmd(O, H1, "k1", { on: false });
  check("C1 unlock without confirmation → CONFIRMATION_REQUIRED", r?.error === "CONFIRMATION_REQUIRED" && r.op === "unlock", r);
  const c = await conf(O, H1, "k1", { on: false });
  check("C2 owner obtains a single-use unlock confirmation (≤60 s)", c?.ok && c.confirmation_id && (Date.parse(c.expires_at) - Date.now()) <= 61000, c);
  r = await cmd(A, H1, "k1", { on: false }, { conf: c?.confirmation_id });
  check("C3 another user cannot use the owner's confirmation", r?.error === "CONFIRMATION_INVALID", r);
  r = await cmd(O, H1, "k1", { on: false }, { conf: c?.confirmation_id, ch: "ai" });
  check("C4 confirmation is bound to its channel (app ≠ ai)", r?.error === "CONFIRMATION_INVALID", r);
  r = await cmd(O, H1, "k1", { on: false }, { conf: c?.confirmation_id });
  check("C5 owner unlocks with the confirmation: queued", r?.ok && r.status === "queued", r);
  unlockCmd = r?.command_id;
  r = await cmd(O, H1, "k1", { on: false }, { conf: c?.confirmation_id });
  check("C6 the same confirmation cannot be used twice", r?.error === "CONFIRMATION_INVALID", r);
  r = await conf(O, H1, "k1", { on: true });
  check("C7 locking needs no confirmation", r?.error === "CONFIRMATION_NOT_NEEDED", r);
  r = await conf(N, H1, "k1", { on: false });
  check("C8 adult without alarm permission cannot unlock while fully armed", r?.reason === "alarm_armed", r);
  r = await conf(G, H1, "k1", { on: false });
  check("C9 guest cannot obtain an unlock confirmation", r?.error === "AUTHZ_DENIED" && r.reason === "no_permission", r);
  const c2 = await conf(A, H1, "k1", { on: false });
  r = await cmd(A, H1, "k1", { on: true }, { conf: c2?.confirmation_id });
  check("C10 adult may lock without using the unlock confirmation (op mismatch harmless)", r?.ok === true, r);
  r = await cmd(A, H1, "k1", { on: false }, { conf: c2?.confirmation_id });
  check("C11 adult unlocks with own confirmation", r?.ok === true && r.status === "queued", r);
}

// ---- D. Alarm ------------------------------------------------------------------------------------------
{
  check("D0 alarm starts fully armed", (await stateOf(O, H1))?.alarm === "full");
  let r = await alarm(G, H1, "off");
  check("D1 guest cannot disarm", r?.reason === "no_permission", r);
  r = await alarm(N, H1, "off");
  check("D2 adult without alarm permission cannot disarm", r?.reason === "no_permission", r);
  r = await alarm(O, H1, "off");
  check("D3 owner disarm without confirmation → CONFIRMATION_REQUIRED", r?.error === "CONFIRMATION_REQUIRED", r);
  r = await alarm(O, H1, "off", { ch: "wall" });
  check("D4 disarm from the wall panel is refused", r?.reason === "channel_not_allowed", r);
  r = await alarm(O, H1, "off", { ch: "voice" });
  check("D5 disarm by voice is refused", r?.reason === "channel_not_allowed", r);
  r = await alarm(O, H1, "off", { ch: "automation" });
  check("D6 disarm by an automation is refused", r?.reason === "automation_not_allowed", r);
  r = await alarm(O, H1, "off", { ch: "presence" });
  check("D7 arrive-home disarm without a verified person at home is refused", r?.reason === "presence_not_verified", r);
  r = await conf(O, H1, "alarm", { mode: "off" }, "presence");
  check("D8 no confirmation can be issued for the presence channel", r?.error === "AUTHZ_DENIED", r);
  check("D9 alarm is still fully armed after all refused attempts", (await stateOf(O, H1))?.alarm === "full");
  const c = await conf(A, H1, "alarm", { mode: "off" });
  r = await alarm(A, H1, "off", { conf: c?.confirmation_id });
  check("D10 adult disarms with a confirmation", r?.ok === true && (await stateOf(A, H1))?.alarm === "off", r);
  r = await alarm(G, H1, "full");
  check("D11 guest cannot arm either (no alarm permission)", r?.reason === "no_permission", r);
  r = await alarm(A, H1, "full");
  check("D12 adult arms without confirmation", r?.ok === true && (await stateOf(A, H1))?.alarm === "full", r);
  r = await alarm(A, H1, "off", { conf: c?.confirmation_id });
  check("D13 replaying a used disarm confirmation is refused", r?.error === "CONFIRMATION_INVALID" && (await stateOf(A, H1))?.alarm === "full", r);
}

// ---- E. Channel restrictions for unlock ----------------------------------------------------------------
{
  let r = await conf(O, H1, "k1", { on: false }, "wall");
  check("E1 no unlock confirmation for the wall panel", r?.reason === "channel_not_allowed", r);
  r = await cmd(O, H1, "k1", { on: false }, { ch: "voice" });
  check("E2 unlock by voice is refused", r?.reason === "channel_not_allowed", r);
  r = await cmd(O, H1, "k1", { on: false }, { ch: "automation" });
  check("E3 unlock by an automation is refused", r?.reason === "automation_not_allowed", r);
  r = await cmd(O, H1, "l2", { on: true }, { ch: "wall" });
  check("E4 ordinary light control from the wall panel still works", r?.ok === true, r);
  r = await cmd(O, H1, "l2", { on: true }, { ch: "sms" });
  check("E5 unknown channel is refused", r?.reason === "invalid_channel", r);
}

// ---- F. Replay protection and rate limits --------------------------------------------------------------
{
  const key = `stg-${RUN}-idem`;
  const r1 = await cmd(O, H1, "l3", { on: true }, { idem: key });
  const r2 = await cmd(O, H1, "l3", { on: true }, { idem: key });
  check("F1 the same idempotency key returns the same command (replayed)", r1?.ok && r2?.replayed === true && r2.command_id === r1.command_id, { r1, r2 });
  const r3 = await cmd(A, H1, "l3", { on: true }, { idem: key });
  check("F2 another user cannot reuse an idempotency key", r3?.error === "CONFLICT", r3);
  const r4 = await cmd(O, H1, "l3", { on: true }, { idem: "short" });
  check("F3 too-short idempotency key is rejected", r4?.error === "VALIDATION", r4);
  let last = null;
  for (let i = 0; i < 12; i++) { last = await conf(Z, H2, "k1", { on: false }); if (last?.error === "RATE_LIMITED") break; }
  check("F4 confirmation requests are rate limited (10 per minute)", last?.error === "RATE_LIMITED", last);
  last = null;
  for (let i = 0; i < 34; i++) { last = await cmd(Z, H2, "l2", { on: i % 2 === 0 }); if (last?.error === "RATE_LIMITED") break; }
  check("F5 command flooding is rate limited (30 per 10 s)", last?.error === "RATE_LIMITED", last);
}

// ---- G. Audit log --------------------------------------------------------------------------------------
{
  const { data: ev, error } = await O.from("security_events").select("kind").eq("household_id", H1).limit(1000);
  const kinds = new Set((ev ?? []).map((e) => e.kind));
  const need = ["command_denied", "confirmation_denied", "confirmation_invalid", "critical_command", "alarm_denied", "alarm_disarmed", "member_added"];
  check("G1 owner sees the security log with all expected event kinds", need.every((k) => kinds.has(k)), { missing: need.filter((k) => !kinds.has(k)), error });
  const { data: ea } = await A.from("security_events").select("id").eq("household_id", H1);
  check("G2 adult cannot read the security log", (ea ?? []).length === 0, ea?.length);
  const { data: ez } = await Z.from("security_events").select("id").eq("household_id", H1);
  check("G3 another household's owner cannot read H1's security log", (ez ?? []).length === 0, ez?.length);
  const { error: ie } = await O.from("security_events").insert({ household_id: H1, kind: "fake", detail: {} });
  check("G4 the owner cannot write fake audit events", !!ie, ie?.message);
  const { data: cc, error: ce } = await O.from("command_confirmations").select("id");
  check("G5 clients cannot read confirmation records", !!ce || (cc ?? []).length === 0, ce?.message ?? cc?.length);
  const { error: de } = await O.from("security_events").delete().eq("household_id", H1).select();
  const { data: ev2 } = await O.from("security_events").select("id").eq("household_id", H1);
  check("G6 the owner cannot delete audit events", (ev2 ?? []).length === (ev ?? []).length, de?.message);
}

// ---- H. Hub: command pickup, acknowledgements, confirmed state (R1 edge function) ----------------------
if (HUB) {
  let h = await hub("POST", { action: "commands" }, "0123456789abcdef0123");
  check("H1 a wrong hub key is refused (401)", h.status === 401, h);
  h = await hub("POST", { action: "claim", name: "Staging Hub" });
  check("H2 hub claims the runner role", h.status === 200 && h.body?.runner === "hub", h);
  h = await hub("GET");
  const pres = h.body?.presence;
  check("H3 hub GET returns settings and presence with kanLarma", h.status === 200 && h.body?.household === H1 && Array.isArray(pres), h.body && { household: h.body.household, presence: pres });
  h = await hub("POST", { action: "commands", name: "Staging Hub" });
  const got = h.body?.commands ?? [];
  const devs = got.map((x) => x.device_id);
  check("H4 hub picks up the authorized real-device commands (l1, k1)", h.status === 200 && devs.includes("l1") && devs.includes("k1"), h.body);
  check("H5 hub receives op and expiry with each command", got.every((x) => x.op && x.expires_at), got);
  check("H6 demo-device and alarm commands are never sent to the hub", !devs.some((d) => !["l1", "k1"].includes(d)), devs);
  h = await hub("POST", { action: "commands", name: "Staging Hub" });
  check("H7 a claimed command is not delivered twice", (h.body?.commands ?? []).length === 0, h.body);
  const { data: claimed } = await O.from("device_commands").select("id,status,claimed_by").in("id", got.map((x) => x.id));
  check("H8 picked-up commands are 'claimed' by the hub", (claimed ?? []).length === got.length && claimed.every((x) => x.status === "claimed" && x.claimed_by?.startsWith("hub:")), claimed);
  // Fail one, succeed the rest.
  const fail = got.find((x) => x.device_id === "k1");
  const res = got.map((x) => (x === fail ? { id: x.id, ok: false, error: "ha_timeout" } : { id: x.id, ok: true }));
  h = await hub("POST", { action: "ack", results: res });
  check("H9 hub acknowledges results", h.status === 200 && h.body?.n === got.length, h.body);
  h = await hub("POST", { action: "ack", results: res });
  check("H10 a second acknowledgement changes nothing", h.body?.n === 0, h.body);
  const { data: after } = await O.from("device_commands").select("id,status,error_code").in("id", got.map((x) => x.id));
  check("H11 command status is succeeded / failed as acknowledged",
    after?.every((x) => (x.id === fail?.id ? x.status === "failed" && x.error_code === "ha_timeout" : x.status === "succeeded")), after);
  const k1 = await devState(O, H1, "k1");
  check("H12 a failed command is visible on the device (last_error)", k1?.last_error === "ha_timeout", k1);
  h = await hub("POST", { action: "states", rows: [{ device_id: "l1", state: { on: true } }, { device_id: "k1", state: { on: true }, online: true }] });
  check("H13 hub reports device states", h.status === 200 && h.body?.n === 2, h.body);
  const l1 = await devState(O, H1, "l1");
  check("H14 hub-reported state is confirmed and clears the matching request", l1?.confirmed === true && l1.source === "hub" && l1.requested === null, l1);
  const k1b = await devState(O, H1, "k1");
  // The other k1 command was acknowledged as done but the lock never reported it: that request stays pending
  // (a FAILED request is cleared – see H12 and the release-gate tests in security.sql 12.6 and r1-lock-ui LK17).
  check("H15 an unmatched request (unlock never happened) stays pending", k1b?.confirmed === true && JSON.stringify(k1b.requested) === '{"on":false}', { requested: k1b?.requested, state: k1b?.state, last_command_id: k1b?.last_command_id, last_error: k1b?.last_error });
  let r = await rpc(A, "report_device_state", { p_household: H1, p_rows: [{ device_id: "l1", state: { on: false } }], p_client: "phone" });
  check("H16 phones cannot overwrite real-device state while a hub is active", r?.ok && r.accepted === 0 && r.rejected?.[0]?.reason === "not_trusted", r);
  // Permission revoked between authorization and pickup.
  r = await cmd(A, H1, "l1", { on: false });
  const pending = r?.command_id;
  await rpc(O, "set_member", { hh: H1, p_user: ID.adult, p_role: "vuxen", p_perms: { ljus: false, varme: true, las: true, larm: true, kamera: true, ladd: true }, p_expires: null });
  h = await hub("POST", { action: "commands", name: "Staging Hub" });
  const { data: rej } = await O.from("device_commands").select("status,error_code").eq("id", pending ?? -1).maybeSingle();
  check("H17 a command whose author lost the permission is rejected at pickup", !(h.body?.commands ?? []).some((x) => x.id === pending) && rej?.status === "rejected" && rej.error_code === "no_permission", { h: h.body, rej });
  await rpc(O, "set_member", { hh: H1, p_user: ID.adult, p_role: "vuxen", p_perms: { ljus: true, varme: true, las: true, larm: true, kamera: true, ladd: true }, p_expires: null });
  h = await hub("POST", { action: "heartbeat", name: "Staging Hub" });
  check("H18 hub heartbeat keeps the runner role and never touches the alarm", h.status === 200 && (await stateOf(O, H1))?.alarm === "full", h.body);
  h = await hub("POST", { action: "log", cat: "agir", title: "Staging-test", sub: RUN });
  check("H19 hub can write to the household log", h.status === 200 && h.body?.ok === true, h.body);
  h = await hub("POST", { action: "bogus" });
  check("H20 unknown hub action is refused", h.status === 400, h);
}

// ---- I. Enforcement (closed by migration 2; still open in phase m1 by design) --------------------------
{
  const { error: e1 } = await G.from("device_commands").insert({ household_id: H1, device_id: "k1", patch: { on: false }, created_by: ID.guest });
  check("I1 guest cannot insert a raw unlock command", !!e1, e1?.message ?? "inserted", "m2");
  const { data: u2, error: e2 } = await A.from("device_state").update({ confirmed: true, source: "hub" }).eq("household_id", H1).eq("device_id", "l2").select();
  check("I2 a phone cannot mark device state as confirmed", !!e2 || (u2 ?? []).length === 0, e2?.message ?? u2, "m2");
  const { data: u3, error: e3 } = await A.from("device_commands").update({ status: "succeeded" }).eq("household_id", H1).select();
  check("I3 a phone cannot change command status directly", !!e3 || (u3 ?? []).length === 0, e3?.message ?? u3?.length, "m2");
  // Remap attack via household_state.haMap by a guest.
  let d = await stateOf(G, H1);
  await G.from("household_state").update({ data: { ...d, haMap: { ...(d?.haMap ?? {}), l2: "lock.front_door" } } }).eq("household_id", H1);
  d = await stateOf(O, H1);
  check("I4 guest cannot remap a light to the lock entity (haMap is owner-only)", !d?.haMap?.l2, d?.haMap, "m2");
  if (d?.haMap?.l2) { const { l2, ...rest } = d.haMap; await O.from("household_state").update({ data: { ...d, haMap: rest } }).eq("household_id", H1); }
  // Disarm by writing the settings row directly.
  d = await stateOf(A, H1);
  await A.from("household_state").update({ data: { ...d, alarm: "off" } }).eq("household_id", H1);
  d = await stateOf(O, H1);
  check("I5 the alarm cannot be disarmed by writing household_state directly", d?.alarm === "full", d?.alarm, "m2");
  if (d?.alarm !== "full") await alarm(O, H1, "full");
  d = await stateOf(G, H1);
  await G.from("household_state").update({ data: { ...d, automations: [{ id: "x", namn: "Gästens" }] } }).eq("household_id", H1);
  d = await stateOf(O, H1);
  check("I6 guest cannot create automations", !(d?.automations ?? []).some((a) => a.id === "x"), d?.automations, "m2");
  if ((d?.automations ?? []).some((a) => a.id === "x")) await O.from("household_state").update({ data: { ...d, automations: [] } }).eq("household_id", H1);
  d = await stateOf(A, H1);
  const seenBefore = d?.hubSeen ?? null;
  await A.from("household_state").update({ data: { ...d, hubSeen: Date.now() + 1e9 } }).eq("household_id", H1);
  d = await stateOf(O, H1);
  check("I7 a phone cannot fake the hub heartbeat", !(Number(d?.hubSeen ?? 0) > Date.now() + 1e8), d?.hubSeen, "m2");
  if (Number(d?.hubSeen ?? 0) > Date.now() + 1e8) await O.from("household_state").update({ data: { ...d, hubSeen: seenBefore } }).eq("household_id", H1);
  let jr = null, lastJ = null;
  for (let i = 0; i < 11; i++) { lastJ = await rpc(Z, "join_household", { p_code: "WRONG" + i, p_display_name: "Z" }); if (i === 0) jr = lastJ; }
  check("I8 wrong invite code returns no household (attempt is recorded)", jr === null, jr, "m2");
  check("I9 invite code guessing is rate limited after 10 failures", lastJ?.exception !== undefined && /För många/.test(lastJ.message ?? ""), lastJ, "m2");
}

// ---- J. Regression: what must keep working -------------------------------------------------------------
{
  let d = await stateOf(O, H1);
  const { error: e1 } = await O.from("household_state").update({ data: { ...d, comfort: 21.5 } }).eq("household_id", H1);
  d = await stateOf(O, H1);
  check("J1 owner can still save ordinary settings", !e1 && d?.comfort === 21.5, e1?.message ?? d?.comfort);
  const { error: e2 } = await A.from("household_state").update({ data: { ...d, automations: [{ id: "k", namn: "Kväll" }] } }).eq("household_id", H1);
  d = await stateOf(O, H1);
  check("J2 adult can still edit automations", !e2 && (d?.automations ?? []).some((a) => a.id === "k"), e2?.message ?? d?.automations);
  const { data: hist, error: e3 } = await G.from("device_state").select("device_id").eq("household_id", H1);
  check("J3 every member can still read device state (live home view)", !e3 && (hist ?? []).length > 0, e3?.message ?? hist?.length);
  const { data: cmds, error: e4 } = await G.from("device_commands").select("id").eq("household_id", H1).limit(5);
  check("J4 members can still read the command list", !e4 && (cmds ?? []).length > 0, e4?.message);
  const { error: e5 } = await A.from("household_members").update({ display_name: "Vuxen " + RUN.slice(-2) }).eq("household_id", H1).eq("user_id", ID.adult);
  check("J5 a member can still change their own display name", !e5, e5?.message);
  const { data: hhs } = await O.rpc("join_household", { p_code: "R1STG1", p_display_name: "Ägare" });
  check("J6 a correct invite code still works (already a member → same household)", hhs === H1, hhs);
}

// ---- K. Expiry (slow) ----------------------------------------------------------------------------------
if (SLOW) {
  const c = await conf(O, H1, "k1", { on: false });
  const r1 = await cmd(O, H1, "k1", { on: false }, { conf: (await conf(O, H1, "k1", { on: false }))?.confirmation_id });
  console.log("      … waiting 62 s for confirmation and command expiry");
  await sleep(62000);
  const r = await cmd(O, H1, "k1", { on: false }, { conf: c?.confirmation_id });
  check("K1 an expired confirmation (> 60 s) is refused", r?.error === "CONFIRMATION_INVALID", r);
  if (HUB) {
    const h = await hub("POST", { action: "commands", name: "Staging Hub" });
    const { data: ex } = await O.from("device_commands").select("status").eq("id", r1?.command_id ?? -1).maybeSingle();
    check("K2 an unlock command not picked up within 60 s expires and is never delivered",
      !(h.body?.commands ?? []).some((x) => x.id === r1?.command_id) && ex?.status === "expired", { h: h.body, ex });
  }
}

const fails = results.filter((r) => !r.ok && !r.expectFail);
const xfail = results.filter((r) => !r.ok && r.expectFail);
const xpass = results.filter((r) => r.ok && r.expectFail);
console.log(`\n${results.length} checks · ${results.filter((r) => r.ok && !r.expectFail).length} passed · ${fails.length} failed` +
  (PHASE === "m1" ? ` · ${xfail.length} expected failures (enforcement not applied yet) · ${xpass.length} unexpected passes` : ""));
process.exit(fails.length ? 1 : 0);
