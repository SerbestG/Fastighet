# Agir Home 2.0 — Device Architecture (Phase 02)

Status: **proposal for review**.

## 1. Today

- `DeviceKind` (14 kinds) plus a single flat `DeviceState` (`on`, `value`, `tone`, `mode`, `reading`, `power`, `alert`, `battery`, …). The meaning of `on` and `value` depends on the kind: `on` means "locked" for a lock, "closed" for a window and "dry" for a leak sensor (`src/devices/types.ts`).
- `DeviceAdapter` is the only path to devices. Implementations: `MockAdapter` (demo), `HomeAssistantAdapter`, and `HybridAdapter` (demo + real side by side).
- The hub drives Home Assistant REST services (`hub/main.ts:461`), and `haMap` maps device ids to HA entities.
- Product catalog (`src/home/catalog.ts`): D1/D2 dimmers, R1/R2 relays, DALI, L10/L75 LED drivers, downlights, P1/P2 plugs, T1 thermostat, J1 blind, M1 motion, K1 button, V1 leak valve, W1 button input, leak and window sensors. All are specified as **Matter over Thread**.

What works: the UI never knows about Home Assistant or Matter, and the adapter seam is clean.
What limits growth: the overloaded `on` / `value` fields can't express multi-function devices (a plug with a switch, power and energy readings; a thermostat with a setpoint, a reading, humidity and a mode). The server also can't validate a command, because it doesn't know what `value` means.

## 2. Capability model

### 2.1 Principle

A device is a **set of capability instances**. Each capability has a typed state, typed commands and constraints. `kind` remains as the *presentation* hint (icon, default UI), but logic uses capabilities only.

```mermaid
classDiagram
  class Device {
    id / legacy_id
    kind
    room_id
    integration_id
    external_ref
    protocol
    critical
  }
  class Capability {
    capability
    instance
    readable
    writable
    config
    perm_key
  }
  class CapabilityState {
    value
    updated_at
    quality
  }
  class Connectivity {
    online
    last_seen_at
    signal
    battery
    protocol
  }
  Device "1" --> "*" Capability
  Capability "1" --> "1" CapabilityState
  Device "1" --> "1" Connectivity
```

### 2.2 Capability catalogue (v1)

| Capability | State | Commands | Config | perm_key | Critical |
|---|---|---|---|---|---|
| `on_off` | `bool` | `on`, `off`, `toggle` | — | from device kind | no |
| `level` | `0–100` % | `set {value, transition_ms}` | min, max | `ljus` | no |
| `color_temp` | `warm`/`neutral`/`cool`/`auto` (+ kelvin when known) | `set` | supported tones | `ljus` | no |
| `timer` | `until` timestamp | `set {seconds}`, `clear` | max | inherits | no |
| `thermostat` | `{setpoint_c, mode: comfort|eco|off}` | `set_setpoint`, `set_mode` | min_c, max_c, step | `varme` | no |
| `temperature` | `°C` (read-only) | — | — | — | — |
| `humidity` | `%` (read-only) | — | — | — | — |
| `cover` | `position 0–100`, `moving` | `open`, `close`, `stop`, `set_position` | — | `ljus` (today: blinds follow light perms) | no |
| `lock` | `locked | unlocked | jammed` | `lock`, `unlock` | supports_codes | `las` (unlock only) | **yes** (unlock) |
| `lock_codes` | slots | `set_code`, `clear_code` | max slots | owner only | **yes** |
| `alarm_panel` | `off | perimeter | full | triggered` | `arm {mode}`, `disarm` | modes | `larm` | **yes** (disarm) |
| `contact` | `open | closed` | — | — | — | — |
| `motion` | `detected`, `last_at`, `lux?` | — | hold_s | — | — |
| `leak` | `dry | wet` | — | — | — | — |
| `valve` | `open | closed` | `open`, `close` | — | `varme`* | **yes** (open after a leak) |
| `button` | `last_press {type, at}` | — | press types | — | — |
| `media` | `{playing, volume}` | `play`, `pause`, `set_volume` | — | — | no |
| `camera` | `{online, stream_ref}` | `snapshot` | — | `kamera` (enforced by `can_camera`) | no |
| `power_meter` | `W` + quality | — | — | — | — |
| `energy_meter` | `Wh` cumulative | — | resets | — | — |
| `ev_charger` | `{connected, charging, limit_pct, mode: smart|now|pause, session_wh}` | `start`, `stop`, `set_mode`, `set_limit` | max_a | `ladd` | no |
| `battery_storage` | `{soc_pct, power_w}` (+ charge/discharge) | `set_mode` (later) | capacity_kwh | owner | no |
| `solar` | `{power_w, energy_today_wh}` | — | peak_kw | — | — |
| `battery_level` (device battery) | `%` | — | — | — | — |

\* The valve permission is open for review. Today a leak valve has no permission key.

### 2.3 Command shape

```json
{ "capability": "thermostat", "action": "set_setpoint", "value": 21.5 }
```

Validation happens in `command_device()` against `device_capabilities.config`: the action must exist, the value must be in range, and the device must be writable. Unknown fields are rejected with `CAPABILITY_UNSUPPORTED`.

### 2.4 Mapping today's kinds → capabilities (backfill)

| DeviceKind | Capabilities |
|---|---|
| `light` | on_off, level, color_temp, timer |
| `strip` | on_off, level, color_temp |
| `relay` | on_off, timer (+ power_meter if reported) |
| `plug` | on_off (+ level if variant `dim`) (+ power_meter, energy_meter if reported) |
| `heat` | thermostat, temperature, on_off |
| `lock` | lock (+ lock_codes if supported) |
| `blind` | cover |
| `camera` | camera |
| `leak` | leak (+ valve when it is a V1) |
| `window` | contact |
| `media` | media |
| `charger` | ev_charger, power_meter |
| `motion` | motion (+ `level`-like "hold time" stays as config) |
| `button` | button |
| (alarm, today a top-level `alarm` field) | a virtual device `alarm` with `alarm_panel` |

**Compatibility.** `device_state.state` keeps today's flat keys during the transition and *adds* a `caps` object. A pure function `toLegacy(caps)` / `fromLegacy(kind, state)` in the shared package converts in both directions, so old clients keep working.

## 3. Device lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant E as Electrician / owner (app)
  participant H as Agir Hub
  participant HA as Home Assistant (Matter server, OTBR)
  participant DB as Supabase
  E->>HA: Commission (QR code, Matter over Thread via BLE)
  HA-->>H: entity_registry_updated
  H->>DB: discovery: register_device(status=pending, external_ref, capabilities from HA)
  DB-->>E: Realtime: new pending device
  E->>DB: upsert_device(room, name, product) → status=active
  H->>DB: states (online, initial values)
  Note over H,DB: Control: command_device → claim/ack (Event doc §5)
  H->>DB: heartbeat per device (last_seen_at)
  H-->>DB: DeviceOffline after timeout
  E->>DB: retire_device → status=retired (state kept for history)
```

| Stage | Rule |
|---|---|
| **Discovery** | The hub listens to the HA entity/device registry (WebSocket `config/entity_registry`), groups entities by HA device and proposes capabilities. Nothing is controllable until a person assigns it to a room (`status: pending → active`). |
| **Registration** | `register_device` is idempotent on `(household_id, external_ref)`. A re-paired device keeps its id if the Matter unique id matches. |
| **Control** | Only through the Command Service. The local fast path is allowed for non-critical capabilities after `authorize_action` (System DEC-05). |
| **Synchronisation** | Push from HA (WebSocket `state_changed`) → hub → `states` with `seq`. Every 5 min the hub runs a full reconcile (`GET /api/states`) to catch missed events. |
| **Connectivity** | Online = HA state not `unavailable` AND `last_seen_at` within the timeout (battery sensors 2 h, mains devices 5 min). Thread signal strength (LQI/RSSI) is reported as `signal` where available (already in `DeviceState.signal`). |
| **Failure** | Offline devices are greyed out and their commands are rejected with `DEVICE_OFFLINE` when `p_require_online`, otherwise queued until `expires_at`. Offline critical devices (lock, leak, alarm) notify the owner after 10 min. |
| **Retirement** | Soft (`status = retired`). The device row and history are kept; `device_state` stops updating. |

## 4. Protocol evaluation

Criteria: local control without the cloud, reliability in a Swedish apartment or house (concrete walls), installation by an electrician, battery life, multi-vendor availability, long-term support, and fit with Home Assistant.

| | **Matter over Thread** | **Matter over Wi-Fi** | **Zigbee** | **Z-Wave** | **Wi-Fi (vendor/cloud APIs)** | **Bluetooth LE** |
|---|---|---|---|---|---|---|
| Local, no cloud | Yes | Yes | Yes | Yes | Often no | Yes (short range) |
| Mesh / range | Self-healing IPv6 mesh; mains devices route | Router-dependent | Mesh | Mesh, sub-GHz (better through walls) | Router-dependent | Point-to-point (mesh rare) |
| Battery sensors | Excellent (sleepy end devices) | Poor | Excellent | Good | Poor | Good |
| Multi-vendor interoperability | Certified device types and clusters | Same | Good, with vendor quirks | Certified | None | None |
| Infrastructure needed | Thread Border Router (HA SkyConnect/ZBT-1 + OTBR, or Apple/Google hubs) | None | Coordinator stick | Controller stick | Internet + vendor account | Proximity |
| Security | Device attestation, per-fabric certificates, encrypted | Same | Network key | S2 | Vendor-dependent | Pairing-dependent |
| Multi-admin (Apple/Google/HA at the same time) | Yes | Yes | No | No | No | No |
| Energy device types | Electrical power/energy measurement, EVSE, solar, battery and heat pump device types exist in recent Matter versions, but **products are still few** | Same | Metering cluster on some plugs | Meter command class | Common (vendor APIs) | Rare |
| Locks with PIN codes | Door Lock cluster supports users/credentials; product support varies | Same | Varies | Mature | Vendor | Vendor |
| Cameras | Very new in Matter; ecosystem immature | Same | No | No | RTSP/ONVIF common | No |

### Decision DEV-01 — Matter over Thread is the primary protocol for Agir products

| | |
|---|---|
| **Proposed** | All Agir-branded devices in the catalogue (dimmers, relays, plugs, thermostat, blinds, sensors, buttons) use **Matter over Thread**. Mains-powered dimmers and relays act as Thread routers, so every room the electrician fits strengthens the mesh. |
| **Existing** | The catalogue is already specified as Matter over Thread, and the installation guide assumes it. |
| **Reason** | Local and cloud-free. Battery sensors last for years. Multi-admin lets a customer also use Apple Home or Google Home without losing Agir. It is a certified standard with long-term vendor support, and Home Assistant has first-class Matter + OTBR support. |
| **Dependencies** | A Thread Border Router (part of the Agir Hub kit: HA + Thread radio); Home Assistant Matter Server add-on. |
| **Trade-offs** | Matter's device types lag behind for energy, EV and cameras. Thread commissioning requires BLE on the installer's phone. Some advanced features (dimmer curves, DALI) still need vendor clusters. |
| **Migration** | None for existing installs; already the specification. |

### Decision DEV-02 — Non-Matter integrations go through Home Assistant, not the hub

| | |
|---|---|
| **Proposed** | Zigbee, Z-Wave (locks with PIN codes, which the hub already supports), Wi-Fi vendor devices, cameras (RTSP/ONVIF/HA camera), EV chargers (OCPP or vendor integration), inverters and batteries (Modbus/vendor) and P1/HAN meters are integrated **via Home Assistant integrations**. The hub only speaks to HA. |
| **Existing** | Same: the hub calls HA services, and `HomeAssistantAdapter` reads HA states. |
| **Reason** | HA maintains more than 2 000 integrations. Writing protocol stacks in the hub would duplicate that work and make Agir responsible for maintaining them. |
| **Dependencies** | HA version pinned per Agir Hub release; an integration allow-list that Agir supports. |
| **Trade-offs** | Agir depends on HA's release cadence and entity naming. This is mitigated by `external_ref` + capability mapping tables per integration, with contract tests against a recorded HA state dump. |
| **Migration** | None. |

### Decision DEV-03 — Bluetooth only for commissioning; Wi-Fi only for high-bandwidth or third-party devices

| | |
|---|---|
| **Proposed** | BLE is used to commission Matter devices only, never for control. Wi-Fi is used for cameras, speakers, EV chargers and inverters, where bandwidth or vendor ecosystems require it. Agir's own low-power devices are never Wi-Fi. |
| **Existing** | Implicit. |
| **Reason** | Wi-Fi drains batteries and congests home routers. BLE range is too short for whole-home control. |
| **Dependencies** | None. |
| **Trade-offs** | Third-party Wi-Fi devices may depend on the vendor's cloud; they are marked `cloud_dependent` in the registry and the UI says so. |
| **Migration** | None. |

## 5. Per device family

| Family | Products | Protocol | Capabilities | Notes |
|---|---|---|---|---|
| **Agir Dimmer** | D1 (in-box), D2 (wall) | Matter/Thread router | on_off, level, color_temp*, timer, power_meter (if the hardware measures) | Neutral wire required for the Thread router role (installation guide) |
| **Agir Relay** | R1, R2 | Matter/Thread router | on_off, timer, power_meter | Fans, outdoor lights, pumps |
| **Agir Hub** | Hub kit (HA + Thread radio) | — (it *is* the border router + runtime) | — | Registered as an `integrations` row, not a device |
| **Lighting** | L10/L75 drivers, downlights, DALI | Matter/Thread; DALI via gateway | on_off, level, color_temp | |
| **Heating / cooling** | T1 thermostat; heat pumps via HA | Matter/Thread; HA for heat pumps | thermostat, temperature, humidity, on_off | Eco lowering = system automation |
| **Blinds** | J1 | Matter/Thread | cover | |
| **Sensors** | M1 motion, window, leak, temperature | Matter/Thread (sleepy end devices) | motion / contact / leak / temperature, battery_level | |
| **Security** | Locks, alarm, cameras | Locks: Matter or Z-Wave via HA; alarm: HA alarm panel; cameras: HA/RTSP | lock, lock_codes, alarm_panel, camera | All `critical`; Security doc §3 |
| **Plugs** | P1 (on/off), P2 (dim) | Matter/Thread router | on_off, level (P2), power_meter, energy_meter | The main source of *measured* device energy |
| **EV charging** | Third-party chargers | OCPP / vendor integration via HA | ev_charger, power_meter, energy_meter | Smart charging = system automation on price |
| **Solar / battery** | Inverters, home batteries | Modbus / vendor integration via HA; Matter device types when products exist | solar, battery_storage, power_meter | Read-only first; battery control later, owner only |
| **Whole-home meter** | P1/HAN port reader | HA integration (DSMR/HAN) | energy_meter, power_meter (import/export) | Enables a measured whole-home total (Energy doc) |

\* `color_temp` only on drivers and lamps that support tunable white.

## 6. Adapter evolution

```ts
// src/devices/types.ts — additive; existing methods remain
interface DeviceAdapter {
  // existing: connect, setDevice, setMany, setAlarm, addDevice, subscribe, disconnect, isDemo, applyQuiet, setTicking
  capabilities?(id: string): CapabilityDescriptor[];          // new, optional
  execute?(id: string, cmd: CapabilityCommand): Promise<void>; // new, optional; default maps to setDevice(fromCommand(cmd))
}
```

- `MockAdapter` gains capability descriptors, so the demo exercises the same validation.
- The hub's HA client gets a `capability → HA service` table (for example `level.set` → `light.turn_on {brightness_pct}`, `lock.unlock` → `lock.unlock`, `thermostat.set_setpoint` → `climate.set_temperature`). This replaces the per-kind `switch` in `hub/main.ts`.
