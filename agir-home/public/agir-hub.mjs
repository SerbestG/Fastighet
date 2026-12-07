// src/home/tones.ts
var TONES = {
  warm: { rgb: "255,176,92", hex: "#FFB35C", label: "Varm" },
  neutral: { rgb: "255,226,184", hex: "#FFE2B8", label: "Neutral" },
  cool: { rgb: "190,215,255", hex: "#CFE3FF", label: "Kall" }
};
function circadian(hour = (/* @__PURE__ */ new Date()).getHours()) {
  if (hour >= 6 && hour < 9) return "neutral";
  if (hour >= 9 && hour < 17) return "cool";
  if (hour >= 17 && hour < 19) return "neutral";
  return "warm";
}
var TONE_OPTIONS = [
  { id: "warm", label: "Varm", dot: TONES.warm.hex },
  { id: "neutral", label: "Neutral", dot: TONES.neutral.hex },
  { id: "cool", label: "Kall", dot: TONES.cool.hex },
  { id: "auto", label: "Dygn", dot: "#E9C98F" }
];

// src/devices/homeAssistantAdapter.ts
var ENTITY_MAP = {
  l1: "light.vardagsrum_tak",
  l2: "light.kok_bank",
  l3: "light.matplats_pendlar",
  l4: "light.hall_spotlights",
  l5: "light.sovrum_tak",
  l6: "light.badrum_spotlights",
  l7: "light.barnrum_tak",
  l8: "light.allrum_tak",
  h1: "climate.vardagsrum_golv",
  h2: "climate.kok_golv",
  h3: "climate.arbetsrum_golv",
  h4: "climate.sovrum_golv",
  h5: "climate.badrum_golv",
  h6: "climate.barnrum_golv",
  b1: "cover.vardagsrum_persienner",
  b2: "cover.sovrum_morklaggning",
  k1: "lock.ytterdorr",
  c1: "camera.entre",
  s1: "binary_sensor.tvatt_lacka",
  s2: "binary_sensor.badrum_lacka",
  w1: "binary_sensor.arbetsrum_fonster",
  w2: "binary_sensor.barnrum_fonster",
  m1: "media_player.vardagsrum",
  m2: "media_player.allrum",
  e1: "switch.laddbox",
  st1: "light.kok_ledlist",
  st2: "light.sovrum_ledlist",
  p1: "light.vardagsrum_golvlampa",
  p2: "switch.kok_kaffebryggare",
  r1: "switch.wc_flakt",
  r2: "switch.utebelysning",
  mo1: "binary_sensor.hall_rorelse",
  mo2: "binary_sensor.badrum_narvaro",
  bt1: "event.sovrum_vridknapp",
  bt2: "event.entre_knapp"
};
var ALARM_ENTITY = "alarm_control_panel.hemmet";
var OKAND = /* @__PURE__ */ new Set(["unavailable", "unknown"]);
var TONE_K = { warm: 2700, neutral: 3500, cool: 5e3 };
var HomeAssistantAdapter = class {
  /**
   * @param map    Agir-enhet → Home Assistant-entitet, t.ex. { l1: 'light.vardagsrum_tak' }
   * @param kindOf vilken sorts enhet ett Agir-id är (från planlösningen)
   */
  constructor(baseUrl, token, map = ENTITY_MAP, kindOf = () => void 0) {
    this.baseUrl = baseUrl;
    this.token = token;
    this.map = map;
    this.kindOf = kindOf;
    for (const [id, ent] of Object.entries(map)) this.byEntity.set(ent, id);
  }
  label = "Home Assistant";
  ws = null;
  msgId = 1;
  listeners = /* @__PURE__ */ new Set();
  byEntity = /* @__PURE__ */ new Map();
  reconnects = 0;
  fails = 0;
  /** Home Assistant nekade token – då slutar vi försöka tills appen startas om. */
  authFailed = false;
  async connect() {
    const res = await fetch(`${this.baseUrl}/api/states`, { headers: this.headers() });
    if (!res.ok) throw new Error(`Home Assistant svarade ${res.status}`);
    const all = await res.json();
    const devices2 = {};
    let alarm2 = "off";
    for (const s of all) {
      const id = this.byEntity.get(s.entity_id);
      if (id && !OKAND.has(s.state)) devices2[id] = this.toState(id, s);
      if (s.entity_id === (this.map.alarm ?? ALARM_ENTITY)) alarm2 = toAlarm(s.state);
    }
    this.openSocket();
    return { devices: devices2, alarm: alarm2 };
  }
  async refresh() {
    try {
      const res = await fetch(`${this.baseUrl}/api/states`, { headers: this.headers() });
      if (!res.ok) return;
      for (const s of await res.json()) {
        const id = this.byEntity.get(s.entity_id);
        if (id && !OKAND.has(s.state)) this.emit({ type: "device", id, state: this.toState(id, s), source: "device" });
      }
    } catch {
    }
  }
  disconnect() {
    this.ws?.close();
    this.ws = null;
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  async setMany(patches) {
    await Promise.all(Object.entries(patches).map(([id, p2]) => this.setDevice(id, p2)));
  }
  async setDevice(id, patch) {
    const entity = this.map[id];
    const kind = this.kindOf(id);
    if (!entity || !kind) return;
    const call = (domain, service, data = {}) => this.call(domain, service, { entity_id: entity, ...data });
    switch (kind) {
      case "relay":
        if (patch.on !== void 0) return call("switch", patch.on ? "turn_on" : "turn_off");
        return;
      case "plug":
        if (entity.startsWith("switch.")) {
          if (patch.on !== void 0) return call("switch", patch.on ? "turn_on" : "turn_off");
          return;
        }
      case "strip":
      case "light":
        if (patch.on === false) return call("light", "turn_off");
        return call("light", "turn_on", {
          ...patch.value !== void 0 ? { brightness_pct: patch.value } : {},
          ...patch.tone ? { color_temp_kelvin: TONE_K[patch.tone === "auto" ? circadian() : patch.tone] } : {}
        });
      case "heat":
        if (patch.mode === "off" || patch.on === false) return call("climate", "set_hvac_mode", { hvac_mode: "off" });
        if (patch.on === true || patch.mode) await call("climate", "set_hvac_mode", { hvac_mode: "heat" });
        if (patch.value !== void 0) await call("climate", "set_temperature", { temperature: patch.value });
        if (patch.mode) await call("climate", "set_preset_mode", { preset_mode: patch.mode === "eco" ? "eco" : "comfort" }).catch(() => {
        });
        return;
      case "lock":
        if (patch.on === void 0) return;
        return call("lock", patch.on ? "lock" : "unlock");
      case "blind":
        return call("cover", "set_cover_position", { position: patch.value ?? (patch.on ? 100 : 0) });
      case "media":
        if (patch.value !== void 0) await call("media_player", "volume_set", { volume_level: patch.value / 100 });
        if (patch.on !== void 0) return call("media_player", patch.on ? "media_play" : "media_pause");
        return;
      case "charger":
        if (patch.value !== void 0 && this.map[`${id}_grans`]) await this.call("number", "set_value", { entity_id: this.map[`${id}_grans`], value: patch.value });
        if (patch.charging !== void 0) return call("switch", patch.charging ? "turn_on" : "turn_off");
        if (patch.mode === "pause") return call("switch", "turn_off");
        if (patch.mode === "now") return call("switch", "turn_on");
        return;
      case "leak":
        if (patch.on === void 0) return;
        if (!this.map.valve) throw new Error("Ingen vattenventil \xE4r kopplad i Home Assistant.");
        return this.call("valve", patch.on ? "open_valve" : "close_valve", { entity_id: this.map.valve });
        return;
      default:
        return;
    }
  }
  async setAlarm(mode) {
    const service = mode === "off" ? "alarm_disarm" : mode === "perimeter" ? "alarm_arm_home" : "alarm_arm_away";
    await this.call("alarm_control_panel", service, { entity_id: this.map.alarm ?? ALARM_ENTITY });
  }
  async addDevice() {
  }
  headers() {
    return { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" };
  }
  async call(domain, service, data) {
    const res = await fetch(`${this.baseUrl}/api/services/${domain}/${service}`, { method: "POST", headers: this.headers(), body: JSON.stringify(data) });
    if (!res.ok) throw new Error(`${domain}.${service} svarade ${res.status}`);
  }
  openSocket() {
    const url = this.baseUrl.replace(/^http/, "ws") + "/api/websocket";
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.type === "auth_required") ws.send(JSON.stringify({ type: "auth", access_token: this.token }));
      else if (msg.type === "auth_invalid") {
        this.authFailed = true;
        this.emit({ type: "connection", online: false });
        ws.close();
      } else if (msg.type === "auth_ok") {
        this.emit({ type: "connection", online: true });
        this.fails = 0;
        if (this.reconnects++ > 0) void this.refresh();
        ws.send(JSON.stringify({ id: this.msgId++, type: "subscribe_events", event_type: "state_changed" }));
      } else if (msg.type === "event") {
        const ns = msg.event?.data?.new_state;
        if (!ns) return;
        if (ns.entity_id === (this.map.alarm ?? ALARM_ENTITY)) {
          this.emit({ type: "alarm", mode: toAlarm(ns.state) });
          return;
        }
        const id = this.byEntity.get(ns.entity_id);
        if (id && !OKAND.has(ns.state)) this.emit({ type: "device", id, state: this.toState(id, ns), source: "device" });
      }
    };
    ws.onclose = () => {
      this.emit({ type: "connection", online: false });
      if (this.ws === ws && !this.authFailed) setTimeout(() => this.openSocket(), Math.min(6e4, 5e3 * 2 ** Math.min(4, this.fails++)));
    };
  }
  emit(e) {
    this.listeners.forEach((l) => l(e));
  }
  toState(id, s) {
    const a = s.attributes;
    const kind = this.kindOf(id);
    const changedAt = Date.parse(s.last_changed);
    switch (kind) {
      case "relay":
        return { on: s.state === "on", value: 0, changedAt };
      case "motion":
        return { on: true, value: 2, lastMotion: s.state === "on" ? Date.now() : void 0, changedAt };
      case "button": {
        const t = Date.parse(s.state);
        const typ = String(a.event_type ?? "");
        return { on: true, value: 0, changedAt, lastPress: Number.isNaN(t) ? void 0 : t, press: /double|2/.test(typ) ? "double" : /long|hold/.test(typ) ? "long" : "single" };
      }
      case "plug":
        if (s.entity_id.startsWith("switch.")) return { on: s.state === "on", value: 0, power: Number(a.current_power_w ?? 0) / 1e3, changedAt };
      case "strip":
      case "light": {
        const k = Number(a.color_temp_kelvin ?? 2700);
        return { on: s.state === "on", value: Math.round(Number(a.brightness ?? 180) / 255 * 100), tone: k < 3100 ? "warm" : k < 4300 ? "neutral" : "cool", changedAt };
      }
      case "heat":
        return {
          on: s.state !== "off",
          value: Number(a.temperature ?? 21),
          reading: Number(a.current_temperature ?? 21),
          mode: s.state === "off" ? "off" : a.preset_mode === "eco" ? "eco" : "comfort",
          changedAt
        };
      case "lock":
        return { on: s.state === "locked", value: 0, changedAt };
      case "blind":
        return { on: s.state !== "closed", value: Number(a.current_position ?? 0), changedAt };
      case "camera": {
        const tok = typeof a.access_token === "string" ? a.access_token : "";
        const stream = tok ? `${this.baseUrl.replace(/\/$/, "")}/api/camera_proxy_stream/${s.entity_id}?token=${tok}` : void 0;
        return { on: s.state !== "unavailable", value: 0, stream, changedAt };
      }
      case "leak":
        return { on: true, value: 0, alert: s.state === "on", changedAt };
      case "window":
        return { on: s.state === "off", value: 0, changedAt };
      case "media":
        return { on: s.state === "playing", value: Math.round(Number(a.volume_level ?? 0.3) * 100), changedAt };
      case "charger":
        return { on: true, value: 80, mode: "smart", charging: s.state === "on", changedAt };
      default:
        return { on: s.state === "on", value: 0, changedAt };
    }
  }
};
function toAlarm(state) {
  if (state === "armed_away" || state === "armed_night") return "full";
  if (state === "armed_home") return "perimeter";
  return "off";
}

// src/home/model.ts
var isLightLike = (p2) => p2.kind === "light" || p2.kind === "strip" || p2.kind === "plug" && p2.variant === "dim";
var r = (floor, id, name, x, y, w, h, area, base, def) => ({ id, name, floor, x, y, w, h, area, base, def });
var OY = 23;
var ROOMS = [
  r("e", "sov", "Sovrum", 0, OY, 135, 224, "8,8 m\xB2", 0.02, "sovrummet"),
  r("e", "kok", "K\xF6k & vardagsrum", 135, OY, 112, 224, "10,5 m\xB2", 0.5, "k\xF6ket"),
  r("e", "bad", "Badrum", 247, OY, 103, 107, "3,4 m\xB2", 0.05, "badrummet"),
  r("e", "entre", "Entr\xE9", 247, OY + 107, 103, 117, "", 0.01, "entr\xE9n"),
  r("e", "altan", "Altan", 147, OY + 224, 203, 110, "", 0, "altanen")
];
var WINDOWS = {
  e: [[168, OY - 2, 56, 3], [280, OY - 2, 27, 3], [-2, OY + 55, 3, 79], [42, OY + 223, 56, 3], [140, OY + 223, 107, 3]],
  o: []
};
var p = (id, kind, room, x, y, name, product, variant) => {
  const floor = ROOMS.find((rm) => rm.id === room).floor;
  return { id, kind, room, floor, x, y: y + OY, name, product, variant };
};
var PLACEMENTS = [
  p("l1", "light", "sov", 68, 80, "Taklampa", "Sunricher Dosdimmer"),
  p("h1", "heat", "sov", 30, 185, "V\xE4rme", "Agir Termostat T1"),
  p("w1", "window", "sov", 14, 95, "F\xF6nster", "Agir F\xF6nstersensor"),
  p("b1", "blind", "sov", 100, 22, "M\xF6rkl\xE4ggning", "Agir Jalusi J1"),
  p("l2", "light", "kok", 190, 75, "Taklampa", "Agir Dosdimmer D1"),
  p("st1", "strip", "kok", 160, 28, "LED-list b\xE4nk", "Agir LED-driver L10"),
  p("h2", "heat", "kok", 222, 192, "Golvv\xE4rme", "Agir Termostat T1"),
  p("p2", "plug", "kok", 225, 28, "Kaffebryggare", "Agir Plugg P1", "onoff"),
  p("m1", "media", "kok", 170, 150, "H\xF6gtalare"),
  p("l3", "light", "bad", 300, 40, "Spotlights", "Agir Dosdimmer D1"),
  p("r1", "relay", "bad", 268, 82, "Fl\xE4kt", "Agir Rel\xE4 R1"),
  p("h3", "heat", "bad", 330, 85, "Golvv\xE4rme", "Agir Termostat T1"),
  p("s1", "leak", "bad", 330, 22, "L\xE4ckagevakt", "Agir L\xE4ckagevakt"),
  p("l4", "light", "entre", 300, 135, "Taklampa", "Agir Dosdimmer D1"),
  p("mo1", "motion", "entre", 265, 128, "R\xF6relsevakt", "Agir R\xF6relsevakt M1"),
  p("bt1", "button", "entre", 268, 200, "Knapp vid d\xF6rren", "Agir Knapp K1", "push"),
  p("k1", "lock", "entre", 322, 205, "Ytterd\xF6rr", "Smart l\xE5s"),
  p("r2", "relay", "altan", 200, 270, "Utebelysning", "Agir Rel\xE4 R1"),
  p("c1", "camera", "altan", 318, 255, "Kamera"),
  p("e1", "charger", "altan", 262, 300, "Laddbox", "Agir Laddbox")
];
var S = (on, value, extra = {}) => ({ on, value, ...extra });
var INITIAL_STATES = {
  l1: S(false, 40, { tone: "warm" }),
  h1: S(true, 19.5, { mode: "eco", reading: 19.7 }),
  w1: S(true, 0, { battery: 94 }),
  b1: S(true, 100),
  l2: S(true, 70, { tone: "warm" }),
  st1: S(true, 50, { tone: "auto" }),
  h2: S(true, 21.5, { mode: "comfort", reading: 21.3 }),
  p2: S(false, 0, { power: 1.1 }),
  m1: S(false, 25),
  l3: S(false, 80, { tone: "neutral" }),
  r1: S(false, 0),
  h3: S(true, 23, { mode: "comfort", reading: 22.6 }),
  s1: S(true, 0, { battery: 97 }),
  l4: S(true, 30, { tone: "warm" }),
  mo1: S(true, 2, { lux: 12, battery: 99 }),
  bt1: S(true, 0, { mode: "allt-av", battery: 100 }),
  k1: S(true, 0),
  r2: S(false, 0),
  c1: S(true, 0),
  e1: S(true, 80, { mode: "smart" })
};
var roomById = (id) => ROOMS.find((rm) => rm.id === id);

// src/home/scenes.ts
var off = (...ids) => Object.fromEntries(ids.map((id) => [id, { on: false }]));
var HOME_SCENES = [
  {
    id: "hemma",
    label: "Hemma",
    dot: "#FFB35C",
    say: "V\xE4lkommen hem. K\xF6ket och entr\xE9n \xE4r t\xE4nda och larmet \xE4r avst\xE4ngt.",
    patches: { l2: { on: true, value: 70 }, st1: { on: true, value: 50 }, l4: { on: true, value: 40 }, k1: { on: true } },
    alarm: "off"
  },
  {
    id: "borta",
    label: "Borta",
    dot: "#E6CFA6",
    say: "Huset \xE4r l\xE5st och larmat, och allt ljus \xE4r sl\xE4ckt.",
    patches: { ...off("m1", "r1", "p2"), k1: { on: true } },
    offOthers: true,
    alarm: "full"
  },
  {
    id: "natt",
    label: "Natt",
    dot: "#A78BFA",
    say: "God natt. Allt \xE4r l\xE5st och entr\xE9n lyser svagt om n\xE5gon g\xE5r upp.",
    patches: { l4: { on: true, value: 5 }, k1: { on: true }, b1: { on: true, value: 0 }, m1: { on: false } },
    offOthers: true,
    alarm: "perimeter"
  },
  {
    id: "film",
    label: "Film",
    dot: "#F472B6",
    say: "Filmdags. K\xF6ket \xE4r nedsl\xE4ckt och h\xF6gtalaren p\xE5.",
    patches: { l2: { on: true, value: 15, tone: "warm" }, st1: { on: true, value: 10, tone: "warm" }, l4: { on: false }, l1: { on: false }, m1: { on: true, value: 60 } }
  },
  {
    id: "morgon",
    label: "Morgon",
    dot: "#FFE2B8",
    say: "Mjukt morgonljus i k\xF6ket och entr\xE9n.",
    patches: { l2: { on: true, value: 50, tone: "neutral" }, st1: { on: true, value: 60 }, l4: { on: true, value: 30 } }
  },
  {
    id: "middag",
    label: "Middag",
    dot: "#FFB35C",
    say: "Varmt ljus i k\xF6ket, d\xE4mpat i entr\xE9n.",
    patches: { l2: { on: true, value: 60, tone: "warm" }, st1: { on: true, value: 40, tone: "warm" }, l4: { on: true, value: 20 } }
  },
  {
    id: "avkoppling",
    label: "Avkoppling",
    dot: "#D6A77A",
    say: "D\xE4mpat varmt ljus och lugn musik.",
    patches: { l2: { on: true, value: 30, tone: "warm" }, st1: { on: true, value: 20, tone: "warm" }, l4: { on: false }, m1: { on: true, value: 25 } }
  },
  {
    id: "semester",
    label: "Semester",
    dot: "#8FB3C9",
    say: "Huset \xE4r l\xE5st och larmat, golvv\xE4rmen f\xF6ljer elpriset och lamporna t\xE4nds ibland som om n\xE5gon vore hemma.",
    patches: { ...off("m1", "r1", "p2"), k1: { on: true } },
    offOthers: true,
    alarm: "full",
    eco: true,
    simulera: true
  }
];
var LIGHT_SCENES = [
  {
    id: "dag",
    label: "Dag",
    dot: "#FFFFFF",
    say: "Fullt ljus i k\xF6ket.",
    patches: { l2: { on: true, value: 90 }, st1: { on: true, value: 80 } }
  },
  {
    id: "lnatt",
    label: "Natt",
    dot: "#A78BFA",
    say: "Allt sl\xE4ckt utom entr\xE9n p\xE5 5 %.",
    patches: { l4: { on: true, value: 5 } },
    offOthers: true
  }
];

// src/agir/smart.ts
function husLage(rader) {
  if (!rader.length) return "okant";
  return rader.some((r2) => r2.hemma) ? "hemma" : "borta";
}
var min = (ms) => Math.round(ms / 6e4);
var rumNamn = (p2) => roomById(p2.room)?.def ?? "";
function varningar({ placements: placements2, devices: devices2, ute: ute2, hus, nu }) {
  const ut = [];
  const sedan = (id) => nu - (devices2[id]?.changedAt ?? nu);
  for (const p2 of placements2.filter((x) => x.kind === "window")) {
    const d = devices2[p2.id];
    if (d && !d.on && ute2 !== null && ute2 < 3 && sedan(p2.id) > 10 * 6e4) {
      ut.push({
        key: `fonster-${p2.id}`,
        kind: "agir",
        url: "/klimat",
        title: `F\xF6nstret i ${rumNamn(p2)} st\xE5r \xF6ppet`,
        body: `Det har st\xE5tt \xF6ppet i ${min(sedan(p2.id))} minuter och det \xE4r ${String(Math.round(ute2)).replace("-", "\u2212")}\xB0 ute.`
      });
    }
  }
  const las = placements2.find((x) => x.kind === "lock");
  if (las && hus === "borta" && devices2[las.id] && !devices2[las.id].on && sedan(las.id) > 2 * 6e4) {
    ut.push({ key: "olast-borta", kind: "las", url: "/sakerhet", title: "Ytterd\xF6rren \xE4r ol\xE5st och ingen \xE4r hemma", body: "Tryck f\xF6r att l\xE5sa den." });
  }
  const tanda = placements2.filter((x) => isLightLike(x) && devices2[x.id]?.on);
  if (hus === "borta" && tanda.length && tanda.every((x) => sedan(x.id) > 10 * 6e4)) {
    ut.push({ key: "ljus-borta", kind: "agir", url: "/ljus", title: `${tanda.length} ${tanda.length === 1 ? "lampa lyser" : "lampor lyser"} och ingen \xE4r hemma`, body: "Tryck f\xF6r att sl\xE4cka." });
  }
  for (const p2 of placements2.filter((x) => x.kind === "plug")) {
    const d = devices2[p2.id];
    if (d?.on && sedan(p2.id) > 3 * 36e5) {
      ut.push({ key: `uttag-${p2.id}`, kind: "agir", url: "/kontroller", title: `${p2.name} har varit p\xE5 i ${Math.floor(sedan(p2.id) / 36e5)} timmar`, body: `${roomById(p2.room)?.name ?? ""} \xB7 tryck f\xF6r att st\xE4nga av.` });
    }
  }
  for (const p2 of placements2.filter((x) => x.kind === "heat")) {
    const d = devices2[p2.id];
    if (typeof d?.reading !== "number") continue;
    if (d.reading < 5) {
      ut.push({ key: `frost-${p2.id}`, kind: "larm", url: "/klimat", title: `Frostrisk i ${rumNamn(p2)}`, body: `Det \xE4r ${String(d.reading).replace(".", ",")}\xB0 inne. Kontrollera v\xE4rmen och vattenledningarna.` });
    } else if (d.on && d.mode !== "off" && d.reading < d.value - 3 && sedan(p2.id) > 2 * 36e5) {
      ut.push({
        key: `kallt-${p2.id}`,
        kind: "agir",
        url: "/klimat",
        title: `${roomById(p2.room)?.name ?? "Rummet"} blir inte varmt`,
        body: `${String(d.reading).replace(".", ",")}\xB0 trots ${String(d.value).replace(".", ",")}\xB0 inst\xE4llt i \xF6ver tv\xE5 timmar. Golvv\xE4rmen kan beh\xF6va ses \xF6ver.`
      });
    }
  }
  return ut;
}

// hub/main.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
var OPT = existsSync("/data/options.json") ? JSON.parse(readFileSync("/data/options.json", "utf8")) : {};
var SUP = process.env.SUPERVISOR_TOKEN;
var HUB_VERSION = "1.1.0";
var CLOUD = (process.env.AGIR_CLOUD ?? "").replace(/\/$/, "");
var TOKEN = OPT.hub_token || process.env.AGIR_HUB_TOKEN || "";
var HA_URL = (process.env.HA_URL || (SUP ? "http://supervisor/core" : "")).replace(/\/$/, "");
var HA_TOKEN = process.env.HA_TOKEN || SUP || "";
var NAME = OPT.name || process.env.AGIR_HUB_NAME || "Agir Hub";
var MAP = {};
try {
  MAP = JSON.parse(OPT.map || process.env.AGIR_MAP || "{}");
} catch {
}
if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/functions\/v1$/.test(CLOUD)) {
  console.error("Saknar eller fel AGIR_CLOUD (https://<projekt>.supabase.co/functions/v1). Ingen standardadress anv\xE4nds.");
  process.exit(1);
}
if (!TOKEN || !HA_URL || !HA_TOKEN) {
  console.error("Saknar hubbnyckel eller Home Assistant (HA_URL/HA_TOKEN). Se Konto \u2192 Agir Hub i appen.");
  process.exit(1);
}
var log = (...a) => console.log((/* @__PURE__ */ new Date()).toLocaleTimeString("sv-SE"), ...a);
function hand(cat, title, sub = "") {
  log(title, sub);
  void fetch(`${CLOUD}/agir-hub`, { method: "POST", headers: { "x-agir-hub": TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ action: "log", cat, title, sub }) }).catch(() => {
  });
}
var hm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
var shared = {};
var koder = [];
var narvaro = [];
var householdName = "";
async function cloud(method, body) {
  const r2 = await fetch(`${CLOUD}/agir-hub`, { method, headers: { "x-agir-hub": TOKEN, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : void 0 });
  if (!r2.ok) throw new Error(`Agir-molnet svarade ${r2.status}: ${await r2.text()}`);
  return r2.json();
}
async function hamta() {
  const j = await cloud("GET");
  shared = j.data ?? {};
  koder = j.codes ?? [];
  narvaro = j.presence ?? [];
  householdName = j.name;
}
async function push(kind, title, body, url = "/") {
  try {
    await fetch(`${CLOUD}/agir-push`, { method: "POST", headers: { "x-agir-hub": TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ kind, title, body, url }) });
  } catch (e) {
    log("Push misslyckades", e);
  }
}
var placements = () => [...PLACEMENTS, ...shared.extra ?? []];
var placement = (id) => placements().find((p2) => p2.id === id);
var ha;
var devices = {};
var alarm = "off";
var real = (id) => id in MAP;
var larmLage = () => "alarm" in MAP ? alarm : shared.alarm ?? "off";
var jagKor = () => !shared.runner || shared.runner === "hub";
var arLas = (id) => placement(id)?.kind === "lock" || (MAP[id] ?? "").startsWith("lock.");
async function set(id, patch) {
  if (!real(id)) return false;
  try {
    await ha.setDevice(id, patch);
    if (!arLas(id)) {
      devices[id] = { ...devices[id], ...patch };
      rapportera(id);
    }
    return true;
  } catch (e) {
    log("Kunde inte styra", id, String(e));
    return false;
  }
}
var attRapportera = /* @__PURE__ */ new Set();
var rapportTimer;
function rapportera(id) {
  attRapportera.add(id);
  rapportTimer ??= setTimeout(() => {
    rapportTimer = void 0;
    const rows = [...attRapportera].filter((x) => devices[x]).map((device_id) => {
      const { timerUntil: _t, ...state } = devices[device_id];
      return { device_id, state };
    });
    attRapportera.clear();
    if (rows.length) void cloud("POST", { action: "states", rows }).catch((e) => log("Realtid:", String(e)));
  }, 300);
}
async function kommandon() {
  if (!jagKor()) return;
  const j = await cloud("POST", { action: "commands", name: NAME }).catch(() => null);
  const results = [];
  for (const k of j?.commands ?? []) {
    if (!real(k.device_id)) {
      results.push({ id: k.id, ok: false, error: "not_connected" });
      continue;
    }
    if (k.expires_at && Date.parse(k.expires_at) < Date.now()) {
      results.push({ id: k.id, ok: false, error: "expired" });
      continue;
    }
    results.push({ id: k.id, ok: await set(k.device_id, k.patch), error: "unavailable" });
  }
  if (results.length) await cloud("POST", { action: "ack", results: results.map((r2) => r2.ok ? { id: r2.id, ok: true } : r2) }).catch((e) => log("Kvittens:", String(e)));
}
var setMany = (patches) => Promise.all(Object.entries(patches).map(([id, p2]) => set(id, p2)));
var sceneById = (id) => [...shared.customScenes ?? [], ...HOME_SCENES, ...LIGHT_SCENES].find((s) => s.id === id);
async function applyScene(sc) {
  const others = sc.offOthers ? Object.fromEntries(placements().filter((p2) => isLightLike(p2) && !(p2.id in sc.patches)).map((p2) => [p2.id, { on: false }])) : {};
  await setMany({ ...others, ...sc.patches });
  if (sc.alarm && sc.alarm !== larmLage() && "alarm" in MAP) {
    try {
      await ha.setAlarm(sc.alarm);
      alarm = sc.alarm;
    } catch {
    }
  }
  if (sc.eco) await setMany(Object.fromEntries(placements().filter((p2) => p2.kind === "heat").map((p2) => [p2.id, { mode: "eco" }])));
  hand("agir", `Scenen ${sc.label} startade`, "Av Agir Hub.");
}
var prisCache = /* @__PURE__ */ new Map();
async function dygnspris(d) {
  const ymd = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const key = `${ymd}_${shared.region ?? "SE3"}`;
  if (prisCache.get(key)) return prisCache.get(key);
  const r2 = await fetch(`https://www.elprisetjustnu.se/api/v1/prices/${key}.json`);
  if (!r2.ok) return null;
  const rows = await r2.json();
  const sum = Array(24).fill(0), n = Array(24).fill(0);
  for (const x of rows) {
    const h = new Date(x.time_start).getHours();
    sum[h] += x.SEK_per_kWh;
    n[h]++;
  }
  const hours = sum.map((v, h) => n[h] ? v / n[h] : NaN);
  if (prisCache.size > 6) prisCache.clear();
  prisCache.set(key, hours);
  return hours;
}
function billigNu(idag, imorgon, h0) {
  const seq = [];
  for (let h = h0; h < 24; h++) seq.push(idag[h]);
  for (let h = 0; seq.length < 24; h++) seq.push(imorgon && !Number.isNaN(imorgon[h]) ? imorgon[h] : idag[h]);
  const pris = seq.map((x, i) => Number.isNaN(x) ? idag[(h0 + i) % 24] : x);
  let best = 0, bestAvg = Infinity;
  for (let i = 0; i + 3 <= pris.length; i++) {
    const a = (pris[i] + pris[i + 1] + pris[i + 2]) / 3;
    if (a < bestAvg - 1e-9) {
      bestAvg = a;
      best = i;
    }
  }
  return best === 0;
}
function solTid(d, rise) {
  const lat = shared.place?.lat ?? 59.33, lon = shared.place?.lon ?? 18.07, rad = Math.PI / 180;
  const N = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 864e5);
  const lngHour = lon / 15, t = N + ((rise ? 6 : 18) - lngHour) / 24, M = 0.9856 * t - 3.289;
  const L = (M + 1.916 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 282.634 + 360) % 360;
  let RA = (Math.atan(0.91764 * Math.tan(L * rad)) / rad + 360) % 360;
  RA = (RA + Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90) / 15;
  const sinDec = 0.39782 * Math.sin(L * rad), cosDec = Math.cos(Math.asin(sinDec));
  const cosH = (Math.cos(90.833 * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad));
  if (cosH > 1 || cosH < -1) return rise ? "08:00" : "16:00";
  const H = (rise ? 360 - Math.acos(cosH) / rad : Math.acos(cosH) / rad) / 15;
  const UT = ((H + RA - 0.06571 * t - 6.622 - lngHour) % 24 + 24) % 24;
  return hm(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) + UT * 36e5));
}
var resolveAt = (spec, d) => spec.startsWith("time:") ? spec.slice(5) : spec === "sunset" ? solTid(d, false) : spec === "sunrise" ? solTid(d, true) : null;
var SEED = {
  a1: { when: "time:23:00", dos: ["scene:natt"] },
  a2: { when: "leave", dos: ["las"] },
  a3: { when: "cheap", dos: ["cheap"] },
  a4: { when: "leak", dos: ["water-off"] },
  a5: { when: "sun", dos: ["ute"] }
};
var rule = (a) => a.when ? { when: a.when, dos: a.dos ?? [] } : SEED[a.id];
async function runAction(d) {
  const P = placements();
  const first = (k) => P.find((p2) => p2.kind === k);
  if (d.startsWith("scene:")) {
    const sc = sceneById(d.slice(6));
    if (sc) await applyScene(sc);
    return;
  }
  if (d.startsWith("plug-off:")) return set(d.slice(9), { on: false });
  switch (d) {
    default:
      if (d.startsWith("on:")) {
        const [, id, v] = d.split(":");
        const p2 = P.find((x) => x.id === id);
        if (p2) await set(id, { on: true, ...v && isLightLike(p2) ? { value: Number(v) } : {} });
        return;
      }
      break;
    case "hall": {
      const l = P.find((p2) => p2.room === "entre" && isLightLike(p2));
      if (l) await set(l.id, { on: true, value: 60 });
      return;
    }
    case "ute":
      await Promise.all(P.filter((p2) => p2.room === "altan" && (p2.kind === "relay" || isLightLike(p2))).map((p2) => set(p2.id, { on: true })));
      return;
    case "varme":
      await Promise.all(P.filter((p2) => p2.kind === "heat").map((p2) => {
        const st = devices[p2.id];
        const c = shared.comfort ?? 21.5;
        return st && st.value < c ? set(p2.id, { on: true, mode: "comfort", value: c }) : null;
      }));
      return;
    case "pers":
      await Promise.all(P.filter((p2) => p2.kind === "blind").map((p2) => set(p2.id, { on: true, value: 0 })));
      return;
    case "musik": {
      const m = first("media");
      if (m) await set(m.id, { on: true });
      return;
    }
    case "las": {
      const l = first("lock");
      if (l && !devices[l.id]?.on) await set(l.id, { on: true });
      return;
    }
    case "water-off":
      await Promise.all(P.filter((p2) => p2.kind === "leak").map((p2) => set(p2.id, { on: false })));
      return;
    case "wake":
      await Promise.all(P.filter((p2) => p2.room === "sov" && isLightLike(p2)).map((p2) => set(p2.id, { on: true, value: 30, tone: "auto" })));
      return;
    case "cheap": {
      const c = first("charger");
      if (c && devices[c.id]?.on) await set(c.id, { charging: true });
      return;
    }
  }
}
var lastRun = /* @__PURE__ */ new Map();
async function trigger(event) {
  for (const a of shared.automations ?? []) {
    const r2 = rule(a);
    if (!a.on || !r2 || r2.when !== event) continue;
    if (a.days && !a.days.includes((/* @__PURE__ */ new Date()).getDay())) continue;
    if (Date.now() - (lastRun.get(a.id) ?? 0) < 9e4) continue;
    lastRun.set(a.id, Date.now());
    hand("agir", `Automation: ${a.name}`, "K\xF6rdes av Agir Hub.");
    for (const d of r2.dos) await runAction(d);
  }
}
var larmSent = /* @__PURE__ */ new Map();
var autoLock;
var unlockedSince = null;
var unlockedSent = false;
var motionLit = /* @__PURE__ */ new Map();
var motionOff = /* @__PURE__ */ new Map();
var heatPaused = /* @__PURE__ */ new Map();
var lyssna = () => ha.subscribe((e) => {
  if (e.type === "alarm") {
    alarm = e.mode;
    return;
  }
  if (e.type !== "device") return;
  const before = devices[e.id];
  devices[e.id] = { ...before, ...e.state };
  rapportera(e.id);
  const p2 = placement(e.id);
  if (!p2 || !jagKor()) return;
  const rum = (roomById(p2.room)?.name ?? "").toLowerCase();
  if (p2.kind === "leak" && e.state.alert && !before?.alert) {
    void trigger("leak");
    hand("sak", "Vattenl\xE4cka", `${rum} \xB7 l\xE4ckagevakten larmar.`);
    void push("lacka", `Vattenl\xE4cka i ${rum}`, "L\xE4ckagevakten larmar. Agir st\xE4nger vattnet om automationen \xE4r p\xE5.", "/sakerhet");
  }
  const larma = (vad) => {
    if (Date.now() - (larmSent.get(p2.room) ?? 0) < 10 * 6e4) return;
    larmSent.set(p2.room, Date.now());
    hand("sak", "Larmet g\xE5r", `${vad} i ${rum} medan huset \xE4r larmat.`);
    void push("larm", "Larmet g\xE5r", `${vad} i ${rum} medan huset \xE4r larmat.`, "/sakerhet");
  };
  const rorelse = p2.kind === "motion" && e.state.lastMotion && e.state.lastMotion !== before?.lastMotion;
  if (rorelse && larmLage() === "full") larma("R\xF6relse");
  if (rorelse) void tandVidRorelse(p2.id, p2.room, e.state.lux);
  if (p2.kind === "window" && before && before.on !== e.state.on) {
    if (!e.state.on && larmLage() !== "off") larma(`${p2.name} \xF6ppnades`);
    void fonsterVarme(p2.room, p2.name, !e.state.on);
  }
  if (p2.kind === "button" && e.state.lastPress && before?.lastPress && e.state.lastPress !== before.lastPress) void tryck(p2.id, p2.room, e.state.press ?? "single");
  if (p2.kind === "lock" && before?.on && !e.state.on) {
    void trigger("door");
    clearTimeout(autoLock);
    autoLock = setTimeout(() => {
      if (!devices[e.id]?.on) {
        hand("sak", "Ytterd\xF6rren l\xE5stes", "Agir Hub l\xE5ste tv\xE5 minuter efter att den l\xE5stes upp.");
        void set(e.id, { on: true });
      }
    }, 12e4);
  }
});
async function tandVidRorelse(id, room, lux) {
  const inst = shared.local?.[id] ?? {};
  if (inst.on === false) return;
  const h = (/* @__PURE__ */ new Date()).getHours();
  const dark = h >= 16 || h < 8 || (lux ?? 100) < 20;
  const lampor = placements().filter((x) => x.room === room && isLightLike(x) && real(x.id));
  if (dark && lampor.length && lampor.every((l) => !devices[l.id]?.on)) {
    const natt = h >= 23 || h < 6;
    await setMany(Object.fromEntries(lampor.map((l) => [l.id, { on: true, value: natt ? 8 : 70 }])));
    motionLit.set(room, lampor.map((l) => l.id));
  }
  const lit = motionLit.get(room);
  if (!lit) return;
  clearTimeout(motionOff.get(room));
  motionOff.set(room, setTimeout(() => {
    void setMany(Object.fromEntries(lit.map((l) => [l, { on: false }])));
    motionLit.delete(room);
  }, Math.max(1, Number(inst.value ?? 2)) * 6e4));
}
async function fonsterVarme(room, namn, open) {
  const heat = placements().filter((x) => x.room === room && x.kind === "heat" && real(x.id));
  if (open) {
    const on = heat.filter((h) => devices[h.id]?.on && devices[h.id]?.mode !== "off");
    if (!on.length || heatPaused.has(room)) return;
    heatPaused.set(room, on.map((h) => ({ id: h.id, mode: devices[h.id]?.mode })));
    await setMany(Object.fromEntries(on.map((h) => [h.id, { mode: "off" }])));
    hand("energi", `V\xE4rmen pausad i ${roomById(room)?.def ?? ""}`, `${namn} \xE4r \xF6ppet.`);
  } else {
    const was = heatPaused.get(room);
    if (!was) return;
    heatPaused.delete(room);
    await setMany(Object.fromEntries(was.map((h) => [h.id, { mode: h.mode ?? "comfort" }])));
    hand("energi", `V\xE4rmen p\xE5 igen i ${roomById(room)?.def ?? ""}`, `${namn} st\xE4ngdes.`);
  }
}
async function tryck(id, room, press) {
  const a = shared.buttons?.[id]?.[press] ?? (press === "single" ? "toggle" : "");
  if (!a) return;
  if (a === "toggle") {
    const lampor = placements().filter((x) => x.room === room && isLightLike(x) && real(x.id));
    const nagonPa = lampor.some((l) => devices[l.id]?.on);
    await setMany(Object.fromEntries(lampor.map((l) => [l.id, { on: !nagonPa, value: devices[l.id]?.value || 70 }])));
  } else if (a === "allt-av") {
    await setMany(Object.fromEntries(placements().filter((x) => isLightLike(x) && devices[x.id]?.on).map((x) => [x.id, { on: false }])));
  } else {
    const sc = sceneById(a.startsWith("scene:") ? a.slice(6) : a);
    if (sc) await applyScene(sc);
  }
}
var simNext = 0;
var simLit = /* @__PURE__ */ new Set();
async function simulering(now) {
  const [sh, sm] = solTid(now, false).split(":").map(Number);
  const m = now.getHours() * 60 + now.getMinutes();
  const pa = shared.simulera && larmLage() === "full" && m >= sh * 60 + sm && m < 23 * 60 + 30;
  if (!pa) {
    if (simLit.size) {
      await setMany(Object.fromEntries([...simLit].map((id) => [id, { on: false }])));
      simLit.clear();
    }
    return;
  }
  if (Date.now() < simNext) return;
  simNext = Date.now() + (10 + Math.random() * 25) * 6e4;
  const kand = placements().filter((x) => ["kok", "sov", "entre"].includes(x.room) && isLightLike(x) && real(x.id));
  if (!kand.length) return;
  const p2 = kand[Math.floor(Math.random() * kand.length)];
  const tand = !devices[p2.id]?.on;
  await set(p2.id, tand ? { on: true, value: 40 + Math.round(Math.random() * 40) } : { on: false });
  if (tand) simLit.add(p2.id);
  else simLit.delete(p2.id);
}
var husForra = null;
var ute = null;
async function utetemp() {
  const p2 = shared.place ?? { lat: 59.33, lon: 18.07 };
  if (ute && Date.now() - ute.at < 30 * 6e4) return ute.t;
  try {
    const r2 = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p2.lat}&longitude=${p2.lon}&current=temperature_2m`);
    const j = await r2.json();
    if (typeof j.current?.temperature_2m === "number") ute = { t: j.current.temperature_2m, at: Date.now() };
  } catch {
  }
  return ute?.t ?? null;
}
async function narvaroOchVarningar() {
  const lage = husLage(narvaro);
  if (lage !== "okant" && lage !== husForra) {
    const forra = husForra;
    husForra = lage;
    if (forra !== null && forra !== "okant" && shared.autoNarvaro !== false) {
      if (lage === "borta") {
        const sc = sceneById("borta");
        if (sc) await applyScene(sc);
        await trigger("leave");
        hand("agir", "Alla har g\xE5tt", "Agir Hub sl\xE4ckte, l\xE5ste och larmade.");
      } else {
        const vem = narvaro.filter((r2) => r2.hemma).map((r2) => r2.namn).join(" och ") || "N\xE5gon";
        const kanLarma = narvaro.some((r2) => r2.hemma && r2.kanLarma === true);
        const sc = sceneById("hemma");
        if (sc) await applyScene(kanLarma ? sc : { ...sc, alarm: void 0 });
        await trigger("home");
        hand("agir", `${vem} kom hem`, kanLarma ? "Agir Hub avlarmade och t\xE4nde." : "Agir Hub t\xE4nde. Larmet \xE4r kvar p\xE5 \u2013 ingen som f\xE5r st\xE4nga av det kom hem.");
      }
    }
  }
  const P = placements().filter((p2) => real(p2.id));
  for (const v of varningar({ placements: P, devices, ute: await utetemp(), hus: lage, nu: Date.now() })) {
    if (Date.now() - (lastRun.get(`varning|${v.key}`) ?? 0) < 6 * 36e5) continue;
    lastRun.set(`varning|${v.key}`, Date.now());
    hand(v.kind === "larm" || v.kind === "las" ? "sak" : "agir", v.title, v.body);
    if (v.kind !== "agir") void push(v.kind, v.title, v.body, v.url);
  }
}
var ECO_FIL = existsSync("/data") ? "/data/agir-eco.json" : "./agir-hub-eco.json";
var eco = new Map((() => {
  try {
    return Object.entries(JSON.parse(readFileSync(ECO_FIL, "utf8")));
  } catch {
    return [];
  }
})());
var sparaEco = () => {
  try {
    writeFileSync(ECO_FIL, JSON.stringify(Object.fromEntries(eco)));
  } catch {
  }
};
var wasCheap = null;
var tickar = false;
async function tick() {
  if (tickar) return;
  tickar = true;
  try {
    await varv();
  } finally {
    tickar = false;
  }
}
async function varv() {
  const now = /* @__PURE__ */ new Date(), t = hm(now);
  try {
    await hamta();
  } catch (e) {
    log(String(e));
  }
  if (!jagKor()) return;
  for (const k of lastRun.keys()) if (k.includes(":") && !k.includes(now.toDateString()) && !k.includes(new Date(Date.now() - 864e5).toDateString())) lastRun.delete(k);
  const idag = now.getDay(), igar = (idag + 6) % 7;
  for (const sc of shared.schedules ?? []) {
    if (!sc.on) continue;
    const start = resolveAt(sc.start, now), stop = sc.stop ? resolveAt(sc.stop, now) : null;
    const stopDag = stop && start && stop < start ? igar : idag;
    if (stop === t && sc.days.includes(stopDag) && !lastRun.has(`${sc.id}:${now.toDateString()}e`)) {
      lastRun.set(`${sc.id}:${now.toDateString()}e`, 1);
      await Promise.all(sc.targets.map((id) => set(id, { on: false })));
    }
    if (!sc.days.includes(idag)) continue;
    if (sc.fade && start) {
      const [h, m] = start.split(":").map(Number);
      const target = new Date(now);
      target.setHours(h, m, 0, 0);
      const left = (target.getTime() - now.getTime()) / 6e4;
      if (left > 0 && left <= sc.fade) {
        const f = 1 - left / sc.fade;
        await Promise.all(sc.targets.map((id) => set(id, { on: true, value: Math.max(1, Math.round(sc.value * f * f)) })));
      }
    }
    const key = `${sc.id}:${now.toDateString()}`;
    if (start === t && !lastRun.has(key + "s")) {
      lastRun.set(key + "s", 1);
      hand("agir", `Schema: ${sc.name}`, "T\xE4ndes av Agir Hub.");
      await Promise.all(sc.targets.map((id) => set(id, { on: true, ...isLightLike(placement(id) ?? { kind: "relay" }) ? { value: sc.value } : {} })));
    }
  }
  for (const a of shared.automations ?? []) {
    const r2 = rule(a);
    if (!a.on || !r2) continue;
    if (a.days && !a.days.includes(now.getDay())) continue;
    if (r2.when === `time:${t}` || r2.when === "sun" && solTid(now, false) === t) await trigger(r2.when);
  }
  const hours = await dygnspris(now).catch(() => null);
  if (hours) {
    const imorgon = now.getHours() >= 13 ? await dygnspris(new Date(now.getTime() + 864e5)).catch(() => null) : null;
    const h = now.getHours(), cheap = billigNu(hours, imorgon, h);
    if (cheap && wasCheap === false) await trigger("cheap");
    wasCheap = cheap;
    const sorted = [...hours].filter((x) => !Number.isNaN(x)).sort((x, y) => x - y);
    const dyr = hours[h] >= sorted[Math.floor(sorted.length * 0.75)] && hours[h] > 1;
    for (const p2 of placements()) {
      const d = devices[p2.id];
      if (!d || !real(p2.id)) continue;
      if (p2.kind === "charger" && d.on) {
        const lage = shared.local?.[p2.id]?.mode ?? d.mode;
        const want = lage === "now" || lage !== "pause" && cheap;
        if (!!d.charging !== want) {
          hand("energi", want ? "Laddningen startade" : "Laddningen pausades", want ? "Elen \xE4r som billigast nu." : "V\xE4ntar p\xE5 billigare el.");
          await set(p2.id, { charging: want });
        }
      }
      if (p2.kind === "heat") {
        if (eco.has(p2.id) && (d.mode !== "eco" || Math.abs(d.value - (eco.get(p2.id) - 1)) > 0.01)) {
          eco.delete(p2.id);
          sparaEco();
          continue;
        }
        if (d.mode !== "eco") continue;
        if (dyr && !eco.has(p2.id)) {
          eco.set(p2.id, d.value);
          sparaEco();
          await set(p2.id, { value: d.value - 1 });
          hand("energi", "Golvv\xE4rmen s\xE4nktes 1\xB0", `${p2.name} \xB7 elen \xE4r dyr just nu.`);
        } else if (!dyr && eco.has(p2.id)) {
          await set(p2.id, { value: eco.get(p2.id) });
          eco.delete(p2.id);
          sparaEco();
          hand("energi", "Golvv\xE4rmen tillbaka", `${p2.name} \xB7 elen \xE4r billigare igen.`);
        }
      }
    }
  }
  await simulering(now);
  await narvaroOchVarningar();
  await dorrkoder();
  if (now.getDay() === 0 && t === "18:00") void cloud("POST", { action: "vecka", tyst: true }).catch(() => {
  });
  const lock = placements().find((p2) => p2.kind === "lock" && real(p2.id));
  const open = !!lock && devices[lock.id] && !devices[lock.id].on;
  if (!open) {
    unlockedSince = null;
    unlockedSent = false;
  } else {
    unlockedSince ??= Date.now();
    if (!unlockedSent && Date.now() - unlockedSince > 10 * 6e4) {
      unlockedSent = true;
      void push("las", "Ytterd\xF6rren \xE4r ol\xE5st", "Den har st\xE5tt ol\xE5st i 10 minuter.", "/sakerhet");
    }
  }
}
async function haTjanst(domain, service, data) {
  const r2 = await fetch(`${HA_URL}/api/services/${domain}/${service}`, { method: "POST", headers: { Authorization: `Bearer ${HA_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(data) });
  if (!r2.ok) throw new Error(`${domain}.${service} svarade ${r2.status}: ${(await r2.text()).slice(0, 120)}`);
}
async function dorrkoder() {
  const lock = placements().find((p2) => p2.kind === "lock" && real(p2.id));
  if (!lock || !koder.length) return;
  const entity_id = MAP[lock.id];
  for (const k of koder) {
    const ute2 = !!k.valid_until && Date.parse(k.valid_until) <= Date.now();
    try {
      if (ute2 && k.status !== "borttagen") {
        if (k.status === "aktiv") await haTjanst("zwave_js", "clear_lock_usercode", { entity_id, code_slot: k.slot });
        await cloud("POST", { action: "code_status", id: k.id, status: "borttagen", info: "" });
        hand("sak", "D\xF6rrkod borttagen", `${k.label} \xB7 tiden har g\xE5tt ut.`);
      } else if (!ute2 && k.status === "vantar") {
        await haTjanst("zwave_js", "set_lock_usercode", { entity_id, code_slot: k.slot, usercode: k.code });
        await cloud("POST", { action: "code_status", id: k.id, status: "aktiv", info: "" });
        hand("sak", "D\xF6rrkod aktiv", `${k.label} kan l\xE5sa upp ytterd\xF6rren${k.valid_until ? ` till och med ${new Date(k.valid_until).toLocaleDateString("sv-SE", { day: "numeric", month: "short" })}` : ""}.`);
      }
    } catch (e) {
      if (k.status === "vantar") await cloud("POST", { action: "code_status", id: k.id, status: "fel", info: "L\xE5set tog inte emot koden. Agir st\xF6der koder p\xE5 Z-Wave-l\xE5s." }).catch(() => {
      });
      log("D\xF6rrkod", k.label, String(e));
    }
  }
}
async function main() {
  await hamta();
  if (!Object.keys(MAP).length) MAP = shared.haMap ?? {};
  if (!Object.keys(MAP).length) {
    console.error("Inga enheter kopplade. Koppla Home Assistant under Anslut i appen f\xF6rst.");
    process.exit(1);
  }
  ha = new HomeAssistantAdapter(HA_URL, HA_TOKEN, MAP, (id) => placement(id)?.kind);
  lyssna();
  const snap = await ha.connect();
  devices = snap.devices;
  alarm = snap.alarm;
  log(`Agir Hub f\xF6r ${householdName} \xB7 ${Object.keys(devices).length} enheter fr\xE5n Home Assistant`);
  await cloud("POST", { action: "claim", name: NAME });
  hand("agir", `${NAME} startade`, `K\xF6r hemmet dygnet runt \xB7 ${Object.keys(devices).length} enheter fr\xE5n Home Assistant \xB7 version ${HUB_VERSION}.`);
  setInterval(() => void tick().catch((e) => log("Fel", String(e))), 3e4);
  for (const id of Object.keys(devices)) rapportera(id);
  let hamtar = false;
  setInterval(() => {
    if (hamtar) return;
    hamtar = true;
    void kommandon().finally(() => {
      hamtar = false;
    });
  }, 2e3);
  setInterval(() => void cloud("POST", { action: "heartbeat", name: NAME }).catch(() => {
  }), 5 * 6e4);
  void tick();
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => {
    void cloud("POST", { action: "release" }).finally(() => process.exit(0));
  });
}
void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
export {
  HUB_VERSION
};
