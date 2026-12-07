// Agir Home – Agir Hub i huset hämtar hushållets inställningar och tar över automationerna.
// Release 1 (säkerhet). Baserad på produktionsversion 7. NOT DEPLOYED – deploy only after migration
// 20261208100000_r1_security_foundation.sql is applied, and with explicit owner approval.
//
// Autentisering: header x-agir-hub: <hubbnyckel> (samma nyckel som för push). Nyckeln ger exakt ett hushåll.
// GET  /agir-hub                                   -> { household, name, data, updated_at, codes, presence }
// POST { action: 'claim' | 'heartbeat' | 'release', name }
// POST { action: 'log', cat, title, sub }             -> en rad i Händelser för hela hushållet
// POST { action: 'code_status', id, status, info }    -> dörrkodens läge i låset
// POST { action: 'vecka', tyst? }                     -> veckosammanfattning i Händelser (notis bara om inte tyst), högst en per vecka
// POST { action: 'states', rows: [{ device_id, state, online? }] } -> riktiga enheters läge (bekräftat av hubben) till alla telefoner
// POST { action: 'commands', name? }                  -> godkända kommandon från telefonerna (tas av hubben, status 'claimed')
// POST { action: 'ack', results: [{ id, ok, error? }] } -> hur det gick (status 'succeeded' / 'failed')
//
// Release 1: hubben skriver aldrig direkt i device_state/device_commands. Den anropar serverns funktioner
// (hub_claim_commands, hub_ack_commands, hub_report_states, hub_presence), som bara lämnar ut kommandon som är
// godkända för en medlem som fortfarande får göra det, inom sitt tidsfönster, och bara för hubbens eget hushåll.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-agir-hub",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const CATS = ["sak", "klim", "energi", "agir"];
const kr = (v: number) => v.toFixed(2).replace(".", ",");

async function vecka(hh: string, token: string, name: string, region: string, tyst: boolean) {
  const sedan = new Date(Date.now() - 7 * 86400000).toISOString();
  const { data: forra } = await admin.from("household_log").select("id").eq("household_id", hh).eq("title", "Veckan som gick").gte("at", new Date(Date.now() - 6 * 86400000).toISOString()).limit(1);
  if (forra?.length) return { ok: false, skal: "redan skickad" };
  const { data: rader } = await admin.from("household_log").select("title, cat").eq("household_id", hh).gte("at", sedan).limit(2000);
  const r = rader ?? [];
  const n = (f: (t: string) => boolean) => r.filter((x) => f(x.title)).length;
  const delar = [
    [n((t) => t.startsWith("Schema:")), "schema", "scheman"],
    [n((t) => t.startsWith("Automation:")), "automation", "automationer"],
    [n((t) => t === "Laddningen startade"), "laddning på billig el", "laddningar på billig el"],
    [n((t) => t === "Golvvärmen sänktes 1°"), "gång värmen sänktes för dyr el", "gånger värmen sänktes för dyr el"],
    [n((t) => t === "Ytterdörren låstes"), "autolåsning", "autolåsningar"],
    [n((t) => t === "Larmet går"), "larm", "larm"],
  ].filter(([c]) => (c as number) > 0).map(([c, en, fler]) => `${c} ${c === 1 ? en : fler}`);
  let snitt: number | null = null;
  try {
    const p: number[] = [];
    for (let i = 1; i <= 7; i++) {
      const d = new Date(Date.now() - i * 86400000);
      const ymd = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const res = await fetch(`https://www.elprisetjustnu.se/api/v1/prices/${ymd}_${region}.json`);
      if (res.ok) for (const x of await res.json() as { SEK_per_kWh: number }[]) p.push(x.SEK_per_kWh);
    }
    if (p.length) snitt = p.reduce((a, b) => a + b, 0) / p.length;
  } catch { /* utan pris */ }
  const skott = r.length - n((t) => t === "Veckan som gick");
  const text = (skott ? `Agir skötte ${skott} saker${delar.length ? ": " + delar.slice(0, 4).join(", ") : ""}.` : "En lugn vecka – inget behövde göras.")
    + (snitt !== null ? ` Elpriset låg på ${kr(snitt)} kr/kWh i snitt (${region}).` : "");
  await admin.from("household_log").insert({ household_id: hh, cat: "agir", title: "Veckan som gick", sub: text.slice(0, 300), source: "hub" });
  if (!tyst) await fetch(`${URL_}/functions/v1/agir-push`, { method: "POST", headers: { "x-agir-hub": token, "Content-Type": "application/json" }, body: JSON.stringify({ kind: "agir", title: `Veckan i ${name}`, body: text, url: "/handelser" }) });
  return { ok: true, text };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const token = req.headers.get("x-agir-hub") ?? "";
    if (!/^[0-9a-f]{16,}$/i.test(token)) return json({ error: "Hubbnyckel saknas" }, 401);
    const { data: t } = await admin.from("household_hub_tokens").select("household_id").eq("token", token).maybeSingle();
    if (!t) return json({ error: "Fel hubbnyckel" }, 401);
    const hh = t.household_id as string;
    const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    if (b.action === "states") {
      const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 200)
        .filter((r: { device_id?: unknown; state?: unknown }) => typeof r.device_id === "string" && r.device_id.length <= 40 && r.state && typeof r.state === "object" && !Array.isArray(r.state))
        .map((r: { device_id: string; state: unknown; online?: unknown }) => ({ device_id: r.device_id, state: r.state, online: r.online !== false }));
      if (!rows.length) return json({ ok: true, n: 0 });
      const { data: n, error } = await admin.rpc("hub_report_states", { p_household: hh, p_rows: rows });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, n });
    }
    if (b.action === "commands") {
      const { data: v, error } = await admin.rpc("hub_claim_commands", { p_household: hh, p_runner: String(b.name ?? "hub").slice(0, 40), p_max: 50 });
      if (error) return json({ error: error.message }, 500);
      return json({ commands: v ?? [] });
    }
    if (b.action === "ack") {
      const results = (Array.isArray(b.results) ? b.results : []).slice(0, 200)
        .filter((r: { id?: unknown }) => Number.isInteger(r.id))
        .map((r: { id: number; ok?: unknown; error?: unknown }) => ({ id: r.id, ok: r.ok === true, error: r.ok === true ? null : String(r.error ?? "failed").slice(0, 80) }));
      const { data: n, error } = await admin.rpc("hub_ack_commands", { p_household: hh, p_results: results });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, n });
    }
    if (b.action === "log") {
      const { count } = await admin.from("household_log").select("id", { count: "exact", head: true }).eq("household_id", hh).gte("at", new Date(Date.now() - 86400000).toISOString());
      if ((count ?? 0) >= 300) return json({ ok: false, error: "För många händelser idag" }, 429);
      const { error } = await admin.from("household_log").insert({ household_id: hh, cat: CATS.includes(b.cat) ? b.cat : "agir", title: String(b.title ?? "").slice(0, 120) || "Agir Hub", sub: String(b.sub ?? "").slice(0, 300), source: "hub" });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }
    if (b.action === "code_status") {
      if (!["aktiv", "fel", "borttagen"].includes(b.status)) return json({ error: "Fel status" }, 400);
      const { error } = await admin.from("door_codes").update({ status: b.status, status_info: String(b.info ?? "").slice(0, 200) }).eq("id", b.id).eq("household_id", hh);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }
    const { data: h } = await admin.from("households").select("name").eq("id", hh).maybeSingle();
    const { data: st } = await admin.from("household_state").select("data, updated_at").eq("household_id", hh).maybeSingle();
    const data = (st?.data ?? {}) as Record<string, unknown>;
    if (b.action === "vecka") return json(await vecka(hh, token, h?.name ?? "hemmet", String(data.region ?? "SE3"), !!b.tyst));
    if (req.method === "GET") {
      const { data: codes } = await admin.from("door_codes").select("id, label, code, slot, valid_until, status").eq("household_id", hh).neq("status", "borttagen");
      // kanLarma: personen får stänga av larmet (ägare, eller medlem med larm-behörighet som inte gått ut).
      // Hubben avlarmar vid hemkomst bara när en sådan person kommer hem.
      const { data: pres } = await admin.rpc("hub_presence", { p_household: hh });
      const presence = ((pres ?? []) as { user_id: string; hemma: boolean; at: string; namn: string; kan_larma: boolean }[])
        .map((p) => ({ user_id: p.user_id, hemma: p.hemma, at: Date.parse(p.at), namn: p.namn, kanLarma: p.kan_larma }));
      return json({ household: hh, name: h?.name ?? "", data, updated_at: st?.updated_at ?? null, codes: codes ?? [], presence });
    }
    if (req.method !== "POST") return json({ error: "Fel metod" }, 405);
    // Bara hubbens egna fält ändras, atomiskt i databasen – inga gamla inställningar (t.ex. larmläget) skrivs tillbaka.
    if (!["claim", "heartbeat", "release"].includes(b.action)) return json({ error: "Okänd åtgärd" }, 400);
    const { data: next, error } = await admin.rpc("hub_set_runner", { p_household: hh, p_action: b.action, p_name: String(b.name ?? "Agir Hub") });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, runner: (next as { runner?: string } | null)?.runner ?? data.runner ?? null });
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
