// Minimal Home Assistant stand-in for staging tests of the real Agir Hub (REST /api/states, /api/services, WebSocket
// auth + state_changed). Records every service call so tests can see exactly what the hub executed.
//   PORT=8899 HA_TOKEN=test node tests/staging/mock-ha.mjs
//   GET /__calls -> [{ at, domain, service, data }]      POST /__fail { service: "lock.unlock" | null } -> make a service fail
//   POST /__delay { ms }                     -> the device changes state this long after a service call (a slow lock)
//   POST /__jam { service: "lock.lock" | null } -> the call succeeds but the device never changes (a jammed lock)
//   POST /__set { entity_id, state }         -> the device changes by itself (key, keypad, someone at the door)
import http from "node:http";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT ?? 8899);
const TOKEN = process.env.HA_TOKEN ?? "test";
const states = new Map([
  ["lock.front_door", { entity_id: "lock.front_door", state: "locked", attributes: { friendly_name: "Ytterdörr" } }],
  ["light.kitchen", { entity_id: "light.kitchen", state: "off", attributes: { friendly_name: "Kök", brightness: 0 } }],
]);
const calls = [];
let failService = null, jamService = null, delayMs = 0;
const sockets = new Set();

function setState(id, state, attributes = {}) {
  const old = states.get(id);
  const neu = { entity_id: id, state, attributes: { ...(old?.attributes ?? {}), ...attributes }, last_changed: new Date().toISOString() };
  states.set(id, neu);
  for (const ws of sockets) ws.send(JSON.stringify({ id: ws.subId ?? 1, type: "event", event: { event_type: "state_changed", data: { entity_id: id, old_state: old, new_state: neu } } }));
}
const body = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { r(JSON.parse(b || "{}")); } catch { r({}); } }); });

const server = http.createServer(async (req, res) => {
  const send = (code, j) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(j)); };
  if (req.url === "/__calls") return send(200, calls);
  if (req.url === "/__fail" && req.method === "POST") { failService = (await body(req)).service ?? null; return send(200, { failService }); }
  if (req.url === "/__jam" && req.method === "POST") { jamService = (await body(req)).service ?? null; return send(200, { jamService }); }
  if (req.url === "/__delay" && req.method === "POST") { delayMs = Number((await body(req)).ms ?? 0); return send(200, { delayMs }); }
  if (req.url === "/__set" && req.method === "POST") { const b = await body(req); setState(b.entity_id, b.state); return send(200, states.get(b.entity_id)); }
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { message: "Unauthorized" });
  if (req.url === "/api/states") return send(200, [...states.values()]);
  const m = req.url?.match(/^\/api\/services\/([a-z_]+)\/([a-z_]+)$/);
  if (m && req.method === "POST") {
    const data = await body(req);
    const [domain, service] = [m[1], m[2]];
    calls.push({ at: new Date().toISOString(), domain, service, data });
    console.log(`call ${domain}.${service} ${JSON.stringify(data)}`);
    if (failService === `${domain}.${service}`) return send(500, { message: "mock failure" });
    const id = data.entity_id;
    if (jamService === `${domain}.${service}`) return send(200, [states.get(id)]);
    if (domain === "lock") { const st = service === "unlock" ? "unlocked" : "locked"; if (delayMs) setTimeout(() => setState(id, st), delayMs); else setState(id, st); }
    else if (domain === "light") setState(id, service === "turn_off" ? "off" : "on", { brightness: data.brightness_pct ? Math.round(data.brightness_pct * 2.55) : 255 });
    return send(200, [states.get(id)]);
  }
  send(404, { message: "not found" });
});
const wss = new WebSocketServer({ server, path: "/api/websocket" });
wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ type: "auth_required", ha_version: "2026.12.0" }));
  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === "auth") {
      if (msg.access_token === TOKEN) { ws.send(JSON.stringify({ type: "auth_ok", ha_version: "2026.12.0" })); sockets.add(ws); }
      else ws.send(JSON.stringify({ type: "auth_invalid", message: "Invalid access token" }));
    } else if (msg.type === "subscribe_events") { ws.subId = msg.id; ws.send(JSON.stringify({ id: msg.id, type: "result", success: true, result: null })); }
    else if (msg.id) ws.send(JSON.stringify({ id: msg.id, type: "result", success: true, result: [] }));
  });
  ws.on("close", () => sockets.delete(ws));
});
server.listen(PORT, () => console.log(`mock Home Assistant on http://127.0.0.1:${PORT}`));
