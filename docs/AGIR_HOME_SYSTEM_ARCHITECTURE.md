# Agir Home 2.0 — System Architecture (Phase 02)

Status: **proposal for review**. Nothing in this document has been implemented, migrated or deployed.
Date: 2026-12-07. Scope: `agir-home` (PWA), `agir-home/hub` (Agir Hub), `agir-hub-addon`, Supabase project `owbfmtzlcbezfhpheyje` (eu-north-1).

Companion documents:

| # | Document | Covers |
|---|---|---|
| 1 | AGIR_HOME_SYSTEM_ARCHITECTURE.md (this) | Product architecture, Core services, multi-client, decision log |
| 2 | [AGIR_HOME_DATABASE_ARCHITECTURE.md](AGIR_HOME_DATABASE_ARCHITECTURE.md) | Data model, table mapping, additive migrations |
| 3 | [AGIR_HOME_API_CONTRACTS.md](AGIR_HOME_API_CONTRACTS.md) | RPCs, edge functions, hub protocol, errors |
| 4 | [AGIR_HOME_EVENT_ARCHITECTURE.md](AGIR_HOME_EVENT_ARCHITECTURE.md) | Event schemas, delivery, idempotency, automation engine runtime |
| 5 | [AGIR_HOME_DEVICE_ARCHITECTURE.md](AGIR_HOME_DEVICE_ARCHITECTURE.md) | Capability model, protocols, device lifecycle |
| 6 | [AGIR_HOME_AI_ARCHITECTURE.md](AGIR_HOME_AI_ARCHITECTURE.md) | Assistant, reasoning vs execution, AI permissions |
| 7 | [AGIR_HOME_ENERGY_ARCHITECTURE.md](AGIR_HOME_ENERGY_ARCHITECTURE.md) | Measurements, tariffs, analytics, optimisation |
| 8 | [AGIR_HOME_SECURITY_ARCHITECTURE.md](AGIR_HOME_SECURITY_ARCHITECTURE.md) | Authz, threat model, reliability |
| 9 | [AGIR_HOME_IMPLEMENTATION_ROADMAP.md](AGIR_HOME_IMPLEMENTATION_ROADMAP.md) | Phased plan, gates, rollback |

---

## 1. Grounding: what the code actually does today

The Phase 01 audit (`docs/AGIR-2.0-AUDIT.md`) is not repeated. The architecture builds on these facts, verified in this phase by reading the source and querying the live schema read-only:

| # | Fact | Evidence |
|---|---|---|
| G1 | **The home is compiled into the app.** Rooms and device placements are TypeScript constants for one home (Djurhuden 8). Devices added later are kept in the `extra` field of the shared JSON blob. | `src/home/model.ts` (`HOME`, `ROOMS`, `PLACEMENTS`), `household_state.data.extra` |
| G2 | **Device permissions are only enforced in the client.** `can()` / `tillats()` in the store check `ljus`, `varme`, `las`, `larm`, `ladd`. RLS on `device_commands`, `device_state` and `household_state` only requires `is_member()`, so any non-expired member can insert an unlock command or change the alarm mode through the API. Only cameras are enforced server-side (`can_camera()`). | `src/state/store.ts:296-310`; `pg_policies` |
| G3 | **Commands are at-most-once, with no result.** `device_commands` has no status, error, idempotency key or expiry column. The hub's `commands` action marks rows `done_at` *when it fetches them*, so a hub crash between the fetch and the Home Assistant call loses the command silently. The hub polls every 2 s. | edge function `agir-hub` v7; `hub/main.ts:112-117` |
| G4 | **All configuration is one JSON blob.** Automations, schedules, custom scenes, button bindings, the alarm mode, runner election and the HA entity map are all stored in `household_state.data`, and the last writer wins. Phones and the hub overwrite each other's whole document. | `src/cloud/index.ts:68` (`SHARED`), `agir-hub` (`claim`/`heartbeat`) |
| G5 | **Automation logic runs in two places.** The phone store (`tick()` every 30 s, on the elected runner phone) and `hub/main.ts` each implement schedules, scenes, autolock, eco heating and smart charging. Scenes are shared code; the trigger and timing logic is duplicated. | `store.ts`, `hub/main.ts:118-125` |
| G6 | **Events live in five places.** `household_log` (human-readable text), `device_history` (user actions only, feeds habit learning), `alerts`, `camera_events`, and an in-memory list of 80 events in the store. There is no shared event envelope. | schema, `store.ts:684` |
| G7 | **The energy log is per phone** (`localStorage` key `agir.energi.v1`). It is only collected while the app is open, and every phone has a different history. | `src/energy/logg.ts` |
| G8 | **Agir parses with rules, on the phone.** Intents call the same `setDevice` / `setMany` as buttons and therefore go through `tillats()`. Confirmations are client-side. System actions (eco lowering) pass `byAgir = true` and skip the permission check by design. | `src/agir/intents.ts`, `store.ts:583-585` |
| G9 | **The hub has one credential**: a static hex token in `household_hub_tokens`. It is sent as `x-agir-hub` to a service-role edge function. It has no scope, no expiry and cannot be rotated from the UI. | `agir-hub` edge function |
| G10 | **Hemvist (`packages/api`) is a separate product** in the same repository. It uses its own PostgreSQL with organisations → areas → properties → buildings → units. Agir Home shares no code or data with it. | `packages/api/src/db/migrations/002_properties.sql` |

What already works well and is kept:
- the `DeviceAdapter` seam (Mock, Home Assistant, Hybrid)
- the shared scene definitions (`home/scenes.ts`), imported by both the app and the hub
- the energy engine as pure functions
- Supabase RLS with `SECURITY DEFINER` helpers that use an empty `search_path`
- per-member permissions with expiry
- Realtime `postgres_changes` per household
- the hub as a 24/7 runner next to Home Assistant

---

## 2. Product architecture

The three product areas, **Control**, **Intelligence** and **Energy**, are *features*, not systems. All three run on one set of Core services. None of them has its own database, its own device path or its own permission logic.

```mermaid
flowchart TB
  subgraph Clients
    M[Mobile PWA]
    T[Tablet / Agir Wall]
    W[Web dashboard]
    X[External integrations]
  end

  subgraph Products["Product layer (features only)"]
    C[Agir Control<br/>rooms, scenes, devices, automations UI]
    I[Agir Intelligence<br/>assistant, suggestions, insights]
    E[Agir Energy<br/>usage, cost, tariffs, optimisation]
  end

  subgraph Core["Agir Home Core (Supabase + Agir Hub)"]
    ID[Identity & Households]
    AZ[Authorization<br/>authorize_action]
    PR[Property & Rooms]
    DR[Device Registry<br/>+ Capabilities]
    ST[Device State]
    CMD[Command Service]
    EV[Event Log + Outbox]
    RT[Realtime fan-out]
    AU[Automation Engine]
    SC[Scenes]
    NO[Notifications]
    IN[Integrations]
    AL[Audit Log]
    EN[Energy Store]
  end

  subgraph Edge["In the home"]
    HUB[Agir Hub<br/>edge runtime]
    HA[Home Assistant<br/>Matter / Thread / Zigbee / Wi-Fi]
    DEV[(Devices)]
  end

  Clients --> Products
  Products --> Core
  CMD --> HUB
  HUB --> HA --> DEV
  DEV --> HA --> HUB --> ST
  HUB --> EV
  AU --> CMD
  I -->|ActionPlan| AZ --> CMD
  E --> EN
```

### 2.1 Layer rules

1. **Clients never talk to devices.** Every state change is a *command* that goes through `authorize_action` and then the Command Service. The local Home Assistant shortcut in `HybridAdapter` stays for latency (see DEC-05), but it must use the same authorization result.
2. **Products never write tables directly.** They call Core RPCs (`API_CONTRACTS §3`). Reads may use RLS-protected selects and Realtime.
3. **Only one runner executes automations: the Agir Hub.** The phone runner remains a fallback for homes without a hub, running the same engine module.
4. **The AI is a client of Core, not a privileged service.** Its output is an `ActionPlan`, which is authorized exactly like a button press, for the same user (`AI_ARCHITECTURE §4`).
5. **Every fact carries provenance**: the source, the timestamp, and a quality level (measured, estimated, calculated or forecast). This is mandatory for energy and recommended for device state.

---

## 3. Agir Home Core services

"Service" means a **bounded module with one owner of its tables and one public interface**. It does *not* mean a deployable microservice. Physically, Core is:

- **PostgreSQL** (tables, RLS, `SECURITY DEFINER` RPCs, triggers) for authorization, invariants and the outbox;
- **Supabase Edge Functions** for actions that need secrets or external calls (`agir-hub`, `agir-push`, `agir-turn`, plus the new `agir-ai`);
- **Agir Hub** (Node, next to Home Assistant) for anything that must run 24/7 or touch local devices;
- **a shared TypeScript package** (`src/core/*`, imported by both the app and the hub), holding the pure logic: capability schemas, the automation evaluator, the energy engine and scene resolution.

| Service | Responsibility | Owns (tables) | Interface | Runs in |
|---|---|---|---|---|
| **Identity & Households** | Users, households, membership, roles, invitations, expiry | `households`, `household_members` | `create_household`, `join_household`, `new_invite_code`, `set_member` (existing) | Postgres |
| **Authorization** | One decision function for every actor (user, AI on behalf of a user, automation, hub, integration) | `role_permissions` (new, optional), `household_members.perms` | `authorize_action(hh, actor, device_id, capability, command) → decision` | Postgres (SQL), mirrored read-only in the client for the UI |
| **Property & Rooms** | Property metadata, floors, rooms, plan geometry, base load per room | `properties`*, `rooms`* | CRUD RPCs, owner only | Postgres |
| **Device Registry** | Devices, products, placements, integration binding (HA entity), capabilities | `devices`*, `device_capabilities`* | `register_device`, `update_device`, `retire_device` | Postgres + Hub (discovery) |
| **Device State** | Last known state per device, connectivity, freshness | `device_state` (extended) | Realtime subscription; written by the hub only | Postgres |
| **Command Service** | Durable, idempotent, authorized commands with result | `device_commands` (extended) | `command_device`, `command_many`, hub `commands.claim` / `commands.ack` | Postgres + `agir-hub` |
| **Event Log** | Append-only domain events, outbox for fan-out | `events`* | Insert through RPCs/triggers only; Realtime | Postgres |
| **Realtime** | Fan-out to clients | (none) | Supabase Realtime channels per household | Supabase |
| **Automation Engine** | Triggers, conditions, actions, schedules, delays; deterministic evaluation; loop/conflict guards | `automations`*, `automation_executions`* | Evaluator module; `run_automation`, `set_automation_enabled` | Hub (primary), phone runner (fallback) |
| **Scenes** | Named sets of device targets plus side effects (alarm, eco, simulation) | `scenes`* (built-ins stay in code) | `activate_scene` | Postgres (authorize) + Hub (execute) |
| **Notifications** | Push, in-app alerts, rate limits, preferences | `alerts`, `push_subscriptions`, `notification_prefs`* | `agir-push` (existing), `notify()` | Edge function |
| **Integrations** | Hub tokens, Home Assistant link, energy sources, external API clients | `integrations`*, `household_hub_tokens` (kept during transition) | `create_integration`, `rotate_integration_secret` | Postgres + Edge |
| **Audit Log** | Who did what, when, through which client, with what result | `events` (category `audit`) + `device_commands` | Read-only views | Postgres |
| **Energy Store** | Measurements, tariffs, aggregates | `energy_measurements`*, `energy_tariffs`*, `energy_hourly`* | Hub ingestion RPC; analytics views | Postgres + Hub |

`*` = new table, created additively (DB doc §4). Nothing existing is dropped or renamed.

### 3.1 Service interaction: one command, end to end

```mermaid
sequenceDiagram
  autonumber
  participant U as Client (any)
  participant DB as Postgres (command_device RPC)
  participant RT as Realtime
  participant H as Agir Hub
  participant HA as Home Assistant
  U->>DB: command_device(hh, device, capability, value, idempotency_key)
  DB->>DB: authorize_action() — deny → error AUTHZ_DENIED
  DB->>DB: insert device_commands (status=queued) ON CONFLICT (idempotency_key) return existing
  DB->>DB: insert events(CommandRequested)
  DB-->>U: {command_id, status: queued}
  DB-->>RT: device_commands INSERT
  RT-->>H: push (or H polls commands.claim every 2 s as fallback)
  H->>DB: commands.claim → status=claimed, lease 15 s
  H->>HA: call service
  HA-->>H: ok / error
  H->>DB: commands.ack(id, succeeded|failed, error)
  H->>DB: device_state upsert + events(DeviceStateChanged)
  DB-->>RT: device_state / device_commands UPDATE
  RT-->>U: new state + command result
```

---

## 4. Multi-client architecture

All clients use **the same Supabase Auth session model, the same RPCs and the same RLS**. No client has its own permission logic. The client-side `can()` is only used to hide controls the server would reject anyway.

| Client | Identity | Typical capabilities | Notes |
|---|---|---|---|
| Mobile PWA (existing) | Member JWT | Everything the member's perms allow | Runner fallback when there is no hub |
| Tablet / **Agir Wall** (`/vagg`, existing) | A **device member**: a dedicated `household_members` row with role `panel` and perms chosen by the owner, e.g. lights and scenes but no `las`/`larm` | Lights, scenes, climate | Long-lived refresh token; can be revoked from Household. Today the Wall runs as whoever is logged in on the tablet; this is the gap that closes. |
| Web dashboard | Member JWT | Same as mobile; adds an energy/report focus | Same PWA build at a desktop breakpoint; not a separate app |
| Agir Hub | Integration credential (hashed token, scoped) | Report state, claim/ack commands, run automations, ingest energy | Never a user. Automation commands it creates are authorized as `actor = automation:<id>` with the owner's grant (Security §3) |
| External integrations (future: electrician app, utility, voice assistants) | OAuth client or scoped integration token | Explicit scopes per integration | Listed and revocable under Household → Integrations |

```mermaid
flowchart LR
  subgraph Actors
    U1[Member JWT<br/>agare / medlem / gast]
    U2[Panel member<br/>role=panel]
    U3[Hub token<br/>scope=hub]
    U4[Integration token<br/>scopes=...]
    U5[AI on behalf of member<br/>actor=ai, subject=member]
  end
  Actors --> AZ{authorize_action}
  AZ -->|allow| CMD[Command Service]
  AZ -->|confirm| CF[Return CONFIRMATION_REQUIRED]
  AZ -->|deny| DN[AUTHZ_DENIED + audit event]
```

---

## 5. Decision log

Every decision follows the requested format. Decisions specific to a single area are in that area's document; the cross-cutting ones are listed here.

### DEC-01 — Keep Supabase + Agir Hub; no new backend service

| | |
|---|---|
| **Proposed** | Core is Postgres (RLS + RPC + triggers) + Edge Functions + the existing Hub. No separate API server, message broker or microservices. |
| **Existing** | Same stack: Supabase (eu-north-1), 3 edge functions, Node hub bundled to `agir-hub.mjs`. |
| **Reason** | The load is small (tens of devices per household, a few commands per minute). Postgres can enforce authorization *inside the transaction* that writes the command, which no external service can do as cheaply. The hub already exists and has the local network access. |
| **Dependencies** | Supabase Realtime and Edge Functions; Home Assistant on the customer's hardware. |
| **Trade-offs** | Business logic is split between SQL and TypeScript. This is mitigated by keeping SQL limited to authorization and invariants, and putting evaluators in the shared TS package. Vendor lock-in to Supabase is accepted; the data model is plain Postgres. |
| **Migration** | None (status quo). |

### DEC-02 — Server-side authorization for every device action (closes G2)

| | |
|---|---|
| **Proposed** | A new `authorize_action()` SQL function plus a `command_device()` RPC. Members lose direct `INSERT` on `device_commands` and direct writes on `device_state` / security-relevant `household_state` fields (Security §2). |
| **Existing** | Client-side `can()` / `tillats()`; RLS = `is_member()`. |
| **Reason** | A guest who lacks `las` can today unlock the door by calling the REST API directly. This is the highest-risk gap in the system. |
| **Dependencies** | DEC-03 (device registry, so the server knows a device's kind); the client switching from `insert` to `rpc`. |
| **Trade-offs** | One extra RPC round trip on cloud commands. The local HA path (HybridAdapter) must also obtain an authorization decision: it calls `authorize_action` (cached for 60 s per device/capability) before calling HA directly. |
| **Migration** | Additive: create the functions and the new policies; switch the client; then revoke direct INSERT (a separate, reversible step). Rows are never touched. |

### DEC-03 — Rooms and devices become data (closes G1)

| | |
|---|---|
| **Proposed** | `properties`, `rooms`, `devices` and `device_capabilities` tables. `model.ts` constants become the **seed** for Djurhuden 8 and the demo home. |
| **Existing** | `ROOMS` / `PLACEMENTS` constants plus `household_state.data.extra`, `haMap`. |
| **Reason** | Each customer currently needs a code change and a deploy. Server-side authorization needs to know a device's kind. The energy and automation engines need stable device ids. |
| **Dependencies** | Backfill script (read the blob, insert rows); the app reads from tables with the constants as offline fallback. |
| **Trade-offs** | More tables and a sync path. Plan geometry (x, y, w, h) moves to the database; this is fine because it is per-home data. |
| **Migration** | Additive tables. Backfill is idempotent (`ON CONFLICT DO NOTHING`, keyed on `(household_id, legacy_id)`). The blob keeps `extra`/`haMap` read-only until all clients have upgraded. |

### DEC-04 — Split the JSON blob into owned tables, gradually (closes G4)

| | |
|---|---|
| **Proposed** | `automations`, `scenes` (custom), `schedules` (as automations with a time trigger), `button_bindings` and `household_settings` columns move out of `household_state.data`. Runner election moves to `integrations`/`hub_heartbeats`. |
| **Existing** | One `jsonb` with last-write-wins. |
| **Reason** | Concurrent edits from two phones and the hub overwrite each other. Row-level ownership allows per-row RLS (for example, only the owner edits automations that unlock). |
| **Dependencies** | DEC-03; Automation Engine (Event doc §7). |
| **Trade-offs** | Clients must load several tables. This is mitigated by one `get_home_snapshot()` RPC that returns everything in one call. |
| **Migration** | Dual-read for one release: tables are the source of truth, and the blob is written for old clients. The blob is never deleted, only frozen. |

### DEC-05 — Keep the local fast path, but make the hub the only executor of record

| | |
|---|---|
| **Proposed** | Phones on the home Wi-Fi may still call Home Assistant directly (HybridAdapter) for latency, but they must (a) get an allow from `authorize_action`, (b) write the command with `status=succeeded, executed_by=client` for the audit trail. The hub remains the sole writer of `device_state`. |
| **Existing** | Phones that reach HA write `device_state` themselves; others queue a command. |
| **Reason** | Sub-100 ms response on the local network matters for lighting. One state writer prevents flapping. |
| **Dependencies** | DEC-02, DEC-06. |
| **Trade-offs** | Two execution paths to test. A phone with a stale authorization cache could act for up to 60 s after a revocation. This is accepted for lighting; for `lock` and `alarm` the cache is 0 s and always goes through the hub. |
| **Migration** | The client change is behind a flag; no data migration. |

### DEC-06 — Durable command lifecycle (closes G3)

See Event doc §5 and API §4. `device_commands` gains `status`, `idempotency_key`, `actor`, `claimed_at`, `lease_until`, `attempts`, `result`, `error_code`, `expires_at`. Claim/ack replaces mark-on-fetch. Delivery is at-least-once, and the hub deduplicates by command id.

### DEC-07 — One automation engine, in the shared TS package (closes G5)

See Event doc §7. The evaluator is a pure function `evaluate(automation, event, context) → ActionPlan | skip`. It is imported by the hub (primary) and the phone runner (fallback only). Every run writes `automation_executions`.

### DEC-08 — One event envelope (closes G6)

See Event doc §3. A new `events` table with a typed envelope. `household_log`, `device_history` and `alerts` are kept and populated **from** events (by trigger or by the writer), so existing UI and habit learning keep working.

### DEC-09 — Energy moves to the hub and the cloud (closes G7)

See Energy doc. The hub samples every 60 s, writes `energy_measurements` (raw, 30-day retention) and `energy_hourly` (aggregated, kept). Phones keep the localStorage log only as an offline cache.

### DEC-10 — AI separated into reasoning and execution (formalises G8)

See AI doc. The `agir-ai` edge function (LLM) and the existing rule parser both output an `ActionPlan`, never a device call. Execution is `execute_plan()`, which calls `authorize_action` per step for the *requesting member*. Critical capabilities require confirmation, which is enforced server-side.

### DEC-11 — Hemvist stays separate

| | |
|---|---|
| **Proposed** | No shared database or code with `packages/api` (Hemvist). A future landlord integration uses the Integrations service (scoped token, Hemvist as an external client). |
| **Existing** | Separate products in the same repository. |
| **Reason** | Different tenants model (organisations vs households), different hosting, different compliance surface. |
| **Dependencies** | None now. |
| **Trade-offs** | `properties` exists in both, with different meanings. Agir's `properties` is per household and has no `org_id`. |
| **Migration** | None. |

---

## 6. Non-goals for Phase 03

- No Kubernetes, message broker, GraphQL layer or separate auth server.
- No rewrite of the UI. Screens switch data sources gradually.
- No Matter controller inside the hub (Home Assistant remains the protocol stack; Device doc §4).
- No cloud-to-device path that bypasses the hub.
