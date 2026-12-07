// Agir Home R1 · rollback verification against STAGING (never production).
// Run AFTER both rollback files are applied, the pre-R1 agir-hub edge function (supabase/rollback/agir-hub.v7.index.ts)
// is deployed and a pre-R1 hub bundle is running against the mock Home Assistant.
// It checks that the pre-R1 app paths work again, that no data was lost, and that R1 RPCs are really gone.
//   STAGING_URL=… STAGING_KEY=… STAGING_PW=… MOCK_HA=http://127.0.0.1:8899 node tests/staging/r1-rollback-smoke.mjs
import { createClient } from "@supabase/supabase-js";

const URL_ = process.env.STAGING_URL ?? "", KEY = process.env.STAGING_KEY ?? "", PW = process.env.STAGING_PW ?? "";
const HA = process.env.MOCK_HA ?? "http://127.0.0.1:8899";
if (!URL_ || !KEY || !PW) throw new Error("STAGING_URL, STAGING_KEY and STAGING_PW are required");
if (URL_.includes("owbfmtzlcbezfhpheyje")) throw new Error("Refusing to run against production");
const H1 = "c1000000-0000-4000-8000-000000000001";
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? "PASS " : "FAIL "} ${name}${cond ? "" : "  " + JSON.stringify(detail ?? null).slice(0, 300)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000) { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await sleep(500); } return v; }
async function login(email) {
  const c = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password: PW });
  if (error) throw new Error(error.message);
  return { c, uid: data.user.id };
}
const haCalls = async () => (await fetch(`${HA}/__calls`)).json();

const O = await login("r1-owner@example.com");
console.log(`R1 rollback verification · ${URL_}\n`);

// 1. R1 server functions are gone (so the R1 client must be rolled back together with the database).
const { error: e1 } = await O.c.rpc("command_device", { p_household: H1, p_device: "l2", p_patch: { on: true }, p_idempotency_key: null, p_channel: "app", p_confirmation: null, p_client: "rb" });
check("R1 command_device no longer exists after rollback", e1 && (e1.code === "PGRST202" || /not find|does not exist/i.test(e1.message)), e1);

// 2. The pre-R1 phone path: direct insert into device_commands, picked up by the pre-R1 hub, executed in Home Assistant.
const n0 = (await haCalls()).length;
const { data: ins, error: e2 } = await O.c.from("device_commands").insert({ household_id: H1, device_id: "l1", patch: { on: false }, created_by: O.uid }).select("id").single();
check("R2 pre-R1 client can queue a command directly again", !e2 && ins?.id, e2);
const call = await until(async () => (await haCalls()).slice(n0).find((x) => x.domain === "light" && x.service === "turn_off" && x.data.entity_id === "light.kitchen"));
check("R3 the pre-R1 hub executes it in Home Assistant", !!call, (await haCalls()).slice(n0));
const st = await until(async () => { const { data } = await O.c.from("device_state").select("state,client").eq("household_id", H1).eq("device_id", "l1").maybeSingle(); return data?.client === "hub" && data.state?.on === false ? data : null; });
check("R4 the pre-R1 hub reports the new state to every phone", !!st, st);

// 3. Pre-R1 settings path (direct household_state write, including the alarm) works again.
const { data: hs0 } = await O.c.from("household_state").select("data").eq("household_id", H1).single();
const { error: e5 } = await O.c.from("household_state").update({ data: { ...hs0.data, alarm: "off" } }).eq("household_id", H1);
const { data: hs1 } = await O.c.from("household_state").select("data").eq("household_id", H1).single();
check("R5 pre-R1 client writes settings (alarm) directly again", !e5 && hs1.data.alarm === "off", e5);
await O.c.from("household_state").update({ data: { ...hs1.data, alarm: "full" } }).eq("household_id", H1);

// 4. join_household behaves as in production (raises on a wrong code).
const { error: e6 } = await O.c.rpc("join_household", { p_code: "NOPE00", p_display_name: "x" });
check("R6 join_household is the production version (wrong code raises 'Fel kod')", e6 && /Fel kod/.test(e6.message), e6);

// 5. No data lost: household settings, HA map and R1 audit data are kept.
check("R7 the household HA map survived the rollback", hs1.data.haMap?.k1 === "lock.front_door" && hs1.data.haMap?.l1 === "light.kitchen", hs1.data.haMap);
const { count: sec } = await O.c.from("security_events").select("id", { count: "exact", head: true }).eq("household_id", H1);
check("R8 the R1 security audit log is kept and still readable by the owner", (sec ?? 0) > 0, sec);
const { count: dev } = await O.c.from("devices").select("device_id", { count: "exact", head: true }).eq("household_id", H1);
check("R9 the device registry table is kept (inert)", (dev ?? 0) > 0, dev);

const failed = results.filter((x) => !x).length;
console.log(`\n${results.length} checks · ${results.length - failed} passed · ${failed} failed`);
process.exit(failed ? 1 : 0);
