# Agir Home 2.0 — API Contracts (Phase 02)

Status: **proposal for review**. Existing endpoints are documented as they are today; new ones are marked **(new)**.

## 1. Transport and authentication

| Caller | Transport | Credential | Identity in SQL |
|---|---|---|---|
| Member (mobile, web, Wall) | Supabase JS → PostgREST RPC (`POST /rest/v1/rpc/<fn>`) and Realtime | Supabase Auth JWT (`Authorization: Bearer`) + `apikey` (publishable) | `auth.uid()` |
| Agir Hub | HTTPS → edge function `agir-hub` | `x-agir-hub: <token>` today → `Authorization: Agir-Hub <integration_id>.<secret>` **(new)** | Edge function resolves the integration and calls RPCs with the service role, passing `p_actor` explicitly |
| AI | Edge function `agir-ai` **(new)** | Member JWT (forwarded) | The member's `auth.uid()`; the edge function never uses the service role for execution |
| External integration | Edge function `agir-api` **(new, later)** | Integration bearer token with scopes | Resolved integration, scopes checked per call |

Conventions:
- All RPCs are `SECURITY DEFINER`, `set search_path = ''`, and **take `p_household uuid` as the first argument** and check membership themselves.
- Timestamps: ISO 8601 UTC. Ids: uuid, except `device_id` / `room_id` in the transition period, which accept the `legacy_id` string.
- Every mutating call accepts `p_idempotency_key text` (client-generated UUIDv4). A repeated key returns the original result with `"replayed": true`.

## 2. Error model

RPCs raise with a stable `SQLSTATE`-free code in the message prefix, and edge functions return JSON:

```json
{ "error": { "code": "AUTHZ_DENIED", "message": "Du har inte behörighet att låsa upp dörren.", "details": { "capability": "lock", "perm": "las" } } }
```

| Code | HTTP (edge) | Meaning | Client behaviour |
|---|---|---|---|
| `UNAUTHENTICATED` | 401 | No or expired credential | Refresh session / re-pair hub |
| `NOT_MEMBER` | 403 | Not a (non-expired) member of the household | Return to household picker |
| `AUTHZ_DENIED` | 403 | Member lacks the permission for this capability | Show the message; Agir says it aloud (existing `taNekad`) |
| `CONFIRMATION_REQUIRED` | 409 | Critical action; returns `confirmation_token` | Show confirm UI, then repeat with the token |
| `CONFIRMATION_INVALID` | 409 | Token expired (60 s), used, or for another plan | Ask again |
| `DEVICE_NOT_FOUND` | 404 | Unknown device id in the household | Reload the snapshot |
| `CAPABILITY_UNSUPPORTED` | 422 | Device lacks the capability, or the value is out of range | Validation message |
| `DEVICE_OFFLINE` | 503 | Hub reports the device unreachable; command not queued if `p_require_online` | Show offline state |
| `HUB_OFFLINE` | 503 | No hub heartbeat within 3 min and no local path | Command queued with `expires_at`; UI shows "väntar på hubben" |
| `RATE_LIMITED` | 429 | Too many commands/log lines per window | Back off |
| `CONFLICT` | 409 | Stale `version` on an update (automations, scenes) | Reload and merge |
| `VALIDATION` | 422 | Malformed input | Fix input |
| `INTERNAL` | 500 | Unexpected | Retry with the same idempotency key |

## 3. Core RPCs

### 3.1 Snapshot (new)

`get_home_snapshot(p_household uuid) → jsonb`

This replaces the six separate loads in `src/cloud/index.ts` (state blob, photos, log, members, codes, device_state).

```json
{
  "household": { "id": "…", "name": "Djurhuden 8", "timezone": "Europe/Stockholm", "price_area": "SE2" },
  "me": { "user_id": "…", "role": "medlem", "perms": { "ljus": true, "las": false }, "expires_at": null },
  "rooms": [{ "id": "…", "legacy_id": "kok", "name": "Kök", "floor": "e", "plan": { "x": 0, "y": 0, "w": 112, "h": 160 } }],
  "devices": [{ "id": "…", "legacy_id": "kok-tak", "room": "kok", "kind": "light", "name": "Taklampa",
                "capabilities": [{ "capability": "on_off" }, { "capability": "level", "config": { "min": 1, "max": 100 } }],
                "critical": false, "allowed": { "on_off": "allow", "level": "allow" } }],
  "state": { "kok-tak": { "on": true, "value": 60, "online": true, "last_seen_at": "…", "seq": 812 } },
  "scenes": [{ "id": "builtin:hemma", "name": "Hemma" }, { "id": "…", "name": "Fredagsmys" }],
  "automations": [{ "id": "…", "name": "Lås kl 23", "enabled": true, "version": 3 }],
  "hub": { "online": true, "last_seen_at": "…", "version": "2.0.0" },
  "server_time": "2026-12-07T10:00:00Z"
}
```

`allowed` is computed by `authorize_action` for each capability (`allow` | `confirm` | `deny`). The UI uses it to hide or mark controls and does not replicate the rules.

### 3.2 Authorization (new)

`authorize_action(p_household uuid, p_device text, p_capability text, p_command jsonb, p_actor_type text default 'user', p_actor_ref text default null) → jsonb`

```json
{ "decision": "allow" | "confirm" | "deny", "perm": "las", "reason": "no_permission" | "member_expired" | "critical_requires_confirmation" | null }
```

This is a pure decision with no side effects. Members can call it for the local fast path (System DEC-05).

### 3.3 Device commands (new; replaces direct INSERT)

`command_device(p_household uuid, p_device text, p_command jsonb, p_idempotency_key text, p_confirmation_token text default null, p_correlation_id uuid default null) → jsonb`

`p_command` is a capability command (Device doc §2.3):

```json
{ "capability": "level", "action": "set", "value": 40, "transition_ms": 400 }
```

Response:

```json
{ "command_id": "…", "status": "queued", "expires_at": "2026-12-07T10:02:00Z", "replayed": false }
```

Errors: `AUTHZ_DENIED`, `CONFIRMATION_REQUIRED` (with `details.confirmation_token`, valid for 60 s, bound to member + device + command hash), `DEVICE_NOT_FOUND`, `CAPABILITY_UNSUPPORTED`, `RATE_LIMITED` (default 30 commands / 10 s / member).

`command_many(p_household, p_commands jsonb[], p_idempotency_key, p_correlation_id) → jsonb` authorizes each command individually and returns a per-command result. Partial success is allowed and reported; it is never silent.

`cancel_command(p_household, p_command_id)` works only while the command is `queued`.

**Compatibility shim.** During the transition the legacy `patch` format (`{on, value, tone, mode, charging}`) is accepted in `p_command` as `{"legacy_patch": {...}}`. It is translated to capability commands by the same mapping the hub uses today.

### 3.4 Scenes

`activate_scene(p_household uuid, p_scene text, p_idempotency_key text, p_confirmation_token text default null) → jsonb`

- `p_scene` is `builtin:<id>` or a scene uuid.
- The scene is expanded server-side into commands. Built-in definitions are mirrored to a read-only `builtin_scenes` view generated from `home/scenes.ts` at deploy time.
- Every expanded command is authorized for the caller. A scene that would disarm the alarm returns `CONFIRMATION_REQUIRED` exactly as a direct disarm would.
- Response: `{ "correlation_id": "…", "commands": [{ "device": "…", "status": "queued" | "denied" }], "denied": 1 }`.

`upsert_scene(p_household, p_scene jsonb, p_version int)` and `delete_scene(p_household, p_id)` are owner-only, or `medlem` for scenes that contain no critical device.

### 3.5 Automations

| RPC | Who | Notes |
|---|---|---|
| `upsert_automation(p_household, p_definition jsonb, p_version int)` | owner; `medlem` if no critical action | Validated against the schema in Event doc §7. `CONFLICT` on stale version. |
| `set_automation_enabled(p_household, p_id, p_enabled)` | owner / creator | |
| `run_automation(p_household, p_id, p_idempotency_key)` | members with permission for every action | Manual "run now"; still goes through the guards. |
| `list_automation_executions(p_household, p_id, p_limit)` | member | Newest first. |

### 3.6 Rooms, devices, integrations (owner)

`upsert_room`, `upsert_device`, `retire_device`, `create_integration(p_household, p_kind, p_name, p_scopes) → { id, secret }` (the secret is shown once), `revoke_integration`, `rotate_integration_secret`.

### 3.7 Energy (read)

| RPC | Returns |
|---|---|
| `energy_summary(p_household, p_period 'day'|'week'|'month'|'year', p_at timestamptz)` | Same shape as today's `Sammanfattning` (`kwh`, `uppmatt`, `uppskattat`, `kr`, `krSpot`, `tackning`, `staplar[]`), computed from `energy_hourly` |
| `energy_live(p_household)` | `{ "power_w": { "measured": 1240, "estimated": 610 }, "by_device": [{ "device": "…", "power_w": 820, "quality": "measured" }], "price": { "sek_kwh": 1.42, "quality": "spot" }, "at": "…" }` |
| `energy_prices(p_area, p_from, p_to)` | Hourly spot prices |

## 4. Hub protocol (edge function `agir-hub`)

The existing actions are kept unchanged for old hub builds. New actions are added; **version negotiation** happens via the `x-agir-hub-version` header.

| Action | Status | Request | Response |
|---|---|---|---|
| `GET /agir-hub` | existing | — | `{household, name, data, updated_at, codes, presence}` + **(new)** `rooms`, `devices`, `automations` when version ≥ 2 |
| `claim` / `heartbeat` / `release` | existing | `{name}` | `{ok, runner}`. (new) Heartbeat writes `integrations.last_seen_at` and `version`. |
| `log` | existing | `{cat, title, sub}` | `{ok}`. Rate limit 300/day kept. |
| `code_status` | existing | `{id, status, info}` | `{ok}` |
| `vecka` | existing | `{tyst?}` | `{ok, text}` |
| `states` | existing → extended | `{rows:[{device_id, state, seq?, online?, observed_at?}]}` | `{ok, n, stale:[device_id]}`. Rows with `seq` ≤ stored `seq` are ignored and reported as stale. |
| `commands` | existing (**deprecated**) | `{}` | Marks as done on fetch. Kept only for hubs < v2. |
| `commands.claim` | **new** | `{max: 20, lease_s: 15}` | `{commands:[{id, device_id, command, attempts, expires_at, correlation_id}]}`. Status → `claimed`, `lease_until` set. Expired leases are reclaimable. |
| `commands.ack` | **new** | `{results:[{id, status:'succeeded'|'failed', error_code?, result?}]}` | `{ok}`. Idempotent: acking a terminal command is a no-op. |
| `events` | **new** | `{events:[Envelope]}` (≤ 200) | `{accepted, duplicates}`. Dedupe on `dedupe_key`. |
| `energy` | **new** | `{measurements:[{source_id, metric, value, unit, measured_at, quality, method, interval_s}]}` | `{accepted, duplicates}` |
| `executions` | **new** | `{executions:[…]}` | `{accepted}`. Dedupe on `(household, dedupe_key)`. |

Failure semantics are in Event doc §5.

## 5. AI endpoint (new edge function `agir-ai`)

`POST /functions/v1/agir-ai` with the member JWT.

Request:
```json
{ "household_id": "…", "text": "släck allt och lås dörren", "channel": "chat", "context": { "screen": "hem", "room": null }, "client_plan": null }
```

Response (the plan only; nothing has been executed yet unless `auto_execute` steps were allowed):
```json
{
  "action_id": "…",
  "reply": "Släcker allt och låser dörren.",
  "plan": { "steps": [
    { "id": "s1", "type": "scene", "scene": "builtin:allt-av", "decision": "allow" },
    { "id": "s2", "type": "command", "device": "dorr", "command": { "capability": "lock", "action": "lock" }, "decision": "allow" }
  ]},
  "status": "executing"
}
```

- Steps with `decision: "confirm"` make the whole response `status: "awaiting_confirmation"` for those steps. The other steps run, which preserves today's behaviour in `intents.ts`.
- `POST /agir-ai/confirm { action_id, step_ids, confirm: true|false }` executes or cancels. The confirmation is bound to the member and expires after 60 s.
- `client_plan`: when the on-device rule parser already produced a plan, the client sends it. The server then **only validates and executes** and makes no LLM call (AI doc §2).

## 6. Realtime channels

| Channel | Source | Payload | Who |
|---|---|---|---|
| `hem-{hh}` (existing) | `postgres_changes` on `household_state`, `household_log`, `door_codes`, `room_photos`, `household_members` | rows | members (RLS) |
| `enheter-{hh}` (existing) | `device_state`, `device_commands` | rows | members |
| `narvaro-{hh}` (existing) | `member_presence` | rows | members |
| `dorr-{hh}`, `kamera-{hh}` (existing, private broadcast) | clients | signalling | members with camera access |
| `events-{hh}` **(new)** | `postgres_changes` INSERT on `events` (category `domain`) | envelope | members |
| `config-{hh}` **(new)** | `rooms`, `devices`, `scenes`, `automations` | rows | members |

Realtime is a **notification** channel, not a source of truth. On reconnect, clients call `get_home_snapshot` (or `events_since(p_household, p_after)`) to repair gaps.

## 7. Versioning and deprecation

- RPC names are versioned only on breaking changes (`command_device_v2`); additive fields are allowed at any time.
- Every edge function response includes `api_version`.
- Deprecated: direct `insert` into `device_commands` / `device_state` from clients, and the hub `commands` action. Removal requires (a) every active hub reporting version ≥ 2 for 14 days and (b) owner approval.
