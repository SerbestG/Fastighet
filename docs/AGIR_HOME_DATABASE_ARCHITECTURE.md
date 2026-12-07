# Agir Home 2.0 — Database Architecture (Phase 02)

Status: **proposal for review**. No migration has been applied. All SQL below is a *design sketch*: it will be reviewed again as concrete migration files in Phase 03 and applied only with the owner's approval.

Principles:
1. **Additive only.** New tables and new nullable columns. No `DROP`, no `RENAME`, no type changes on existing columns, and no `DELETE` of existing rows.
2. **Every household-scoped table has `household_id uuid not null`** and RLS enabled, with policies built on `is_member()` / `is_owner()` / `authorize_action()`.
3. **Writes that carry business rules go through `SECURITY DEFINER` RPCs** with `set search_path = ''` (matches the existing functions).
4. **Timestamps are `timestamptz`, units are explicit in the column name** (`_w`, `_wh`, `_kwh`, `_c`, `_sek`), and quality/provenance columns sit next to every measured value.

---

## 1. Existing schema (verified read-only, 2026-12-07)

| Table | Rows | Purpose today |
|---|---|---|
| `households` | 24 | id, name, invite_code, created_by |
| `household_members` | 2 | role (`agare`/`medlem`/`gast`), `perms jsonb`, `expires_at`; UPDATE granted only on `display_name` |
| `household_state` | 24 | **one JSON blob** of shared settings (automations, schedules, scenes, alarm, runner, haMap, extra devices…) |
| `device_state` | 80 | last state per `(household_id, device_id)`, `state jsonb`, `client` |
| `device_commands` | 0 | queued patches; `done_at` marks completion |
| `device_history` | 9 | user actions (`on_`, `value`) for habit learning |
| `household_log` | 32 | human-readable event lines (cat, title, sub, source) |
| `alerts` | 68 | notification records |
| `camera_events` | 32 | doorbell/motion with image, clip, answered_by |
| `door_codes` | 3 | lock PIN codes per member (owner-only RLS) |
| `member_presence` | 4 | home/away per member |
| `household_hub_tokens` | 24 | static hub token per household |
| `push_subscriptions` | 0 | Web Push endpoints |
| `room_photos` | 24 | room images (`data` text) |
| `household_abonnemang` | 0 | camera subscription flag |
| `leads` | 2 | website bookings (public INSERT) |

Functions: `is_member`, `is_owner`, `can_camera`, `kamera_aktiv`, `create_household`, `join_household`, `new_invite_code`, `set_member`, `agir_get_vapid`, `agir_set_vapid` (all `SECURITY DEFINER`).

---

## 2. Target entity model

```mermaid
erDiagram
  households ||--o{ household_members : has
  households ||--o| properties : "describes"
  properties ||--o{ rooms : contains
  households ||--o{ devices : owns
  rooms ||--o{ devices : "placed in"
  devices ||--o{ device_capabilities : exposes
  devices ||--|| device_state : "current state"
  devices ||--o{ device_commands : receives
  households ||--o{ integrations : connects
  integrations ||--o{ devices : "bound via"
  households ||--o{ automations : defines
  automations ||--o{ automation_executions : runs
  households ||--o{ scenes : defines
  households ||--o{ events : emits
  devices ||--o{ energy_measurements : measures
  households ||--o{ energy_measurements : "whole-home meter"
  households ||--o{ energy_tariffs : "price model"
  households ||--o{ energy_hourly : aggregates
  households ||--o{ ai_recommendations : receives
  households ||--o{ ai_actions : "plans and results"
  households ||--o{ alerts : notifies
  household_members ||--o{ ai_memory : "approved facts"
```

---

## 3. Mapping: requested entities → existing tables

| Entity | Decision | Table(s) | Notes |
|---|---|---|---|
| Users | **Reuse** | `auth.users` + `household_members.display_name` | No profile table needed yet. |
| Households | **Reuse** | `households` | Add nullable `timezone text default 'Europe/Stockholm'` and `price_area text` (SE1–SE4). Today `region` lives in the blob. |
| Properties | **New** | `properties` (1:1 with household for now) | Address, area m², build year, heating type, main fuse (A), grid operator. Fields optional. |
| Rooms | **New** | `rooms` | Replaces `ROOMS` constant; keeps `legacy_id` (`'kok'`, `'sov'`…) so existing ids still resolve. `room_photos.room` keeps referencing `legacy_id`. |
| Devices | **New** | `devices` | Replaces `PLACEMENTS` + `extra` + `haMap`. `legacy_id` = today's device id, so `device_state.device_id` stays valid. |
| DeviceCapabilities | **New** | `device_capabilities` | One row per capability instance (Device doc §2). |
| DeviceStates | **Extend** | `device_state` | Add `online bool`, `last_seen_at`, `source text`, `quality text`, `seq bigint`. Keep `state jsonb` as the capability-value map. |
| (Commands) | **Extend** | `device_commands` | Add lifecycle columns (§4.4). Existing columns keep their meaning; `done_at` is set when status reaches a terminal state. |
| Integrations | **New + keep** | `integrations` (+ `household_hub_tokens` kept during transition) | Hub, Home Assistant, energy sources, OAuth clients. Secrets stored hashed. |
| Automations | **New** | `automations` | Replaces `data.automations` + `data.schedules` + `data.buttons` (button = trigger). |
| AutomationExecutions | **New** | `automation_executions` | One row per evaluation that ran or was blocked. |
| Scenes | **New** | `scenes` | Custom scenes only; built-in scenes stay in `home/scenes.ts` (versioned with code) and are referenced as `builtin:<id>`. |
| Events | **New** | `events` | Envelope (Event doc §3). `household_log`, `device_history` and `alerts` are kept and fed from it. |
| EnergyMeasurements | **New** | `energy_measurements` (raw), `energy_hourly` (aggregate) | Energy doc §3. |
| EnergyTariffs | **New** | `energy_tariffs`, `energy_prices` | Spot price cache + grid tariff + fixed fees. |
| AIRecommendations | **New** | `ai_recommendations` | Energy and habit suggestions with evidence and lifecycle. |
| (AI actions) | **New** | `ai_actions` | Every ActionPlan: input, plan, confirmation, result. |
| (AI memory) | **New** | `ai_memory` | Only facts the member has approved (AI doc §5). |
| Notifications | **Reuse + extend** | `alerts`, `push_subscriptions` | Add `alerts.severity`, `alerts.event_id`, `alerts.read_at`; new `notification_prefs`. |
| Audit | **Reuse** | `events` (category `audit`) + `device_commands` | No separate audit table; the event log is append-only. |

---

## 4. New and extended tables (design sketch)

### 4.1 Property and rooms

```sql
create table public.properties (
  household_id uuid primary key references public.households(id) on delete cascade,
  street text, postal_code text, city text,
  living_area_m2 numeric(6,1),
  heating text check (heating in ('district','heat_pump','direct_electric','other')),
  main_fuse_a smallint,
  grid_operator text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  legacy_id text not null,                 -- 'kok', 'sov' … (today's ids)
  name text not null,
  floor text not null default 'e',
  plan jsonb,                              -- {x,y,w,h} in plan units (today's PLAN_W/PLAN_H)
  area_m2 numeric(5,1),
  base_load_w integer,                     -- today's Room.base (kW) × 1000, marked estimated
  sort smallint not null default 0,
  unique (household_id, legacy_id)
);
```

### 4.2 Devices and capabilities

```sql
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  legacy_id text not null,                 -- equals device_state.device_id today
  room_id uuid references public.rooms(id) on delete set null,
  kind text not null,                      -- existing DeviceKind values
  name text not null,
  product text,                            -- catalog SKU, e.g. 'D1'
  variant text,
  integration_id uuid references public.integrations(id) on delete set null,
  external_ref text,                       -- HA entity_id, Matter node/endpoint
  protocol text check (protocol in ('matter_thread','matter_wifi','zigbee','zwave','wifi','ble','virtual')),
  is_demo boolean not null default false,
  plan jsonb,                              -- {x,y,floor}
  critical boolean not null default false, -- lock, alarm, leak valve: stricter authz
  status text not null default 'active' check (status in ('pending','active','retired')),
  created_at timestamptz not null default now(),
  unique (household_id, legacy_id)
);

create table public.device_capabilities (
  device_id uuid not null references public.devices(id) on delete cascade,
  household_id uuid not null,              -- denormalised for RLS
  capability text not null,                -- 'on_off','level','color_temp','lock','thermostat_setpoint',…
  instance text not null default 'main',
  readable boolean not null default true,
  writable boolean not null default true,
  config jsonb not null default '{}',      -- {min,max,step,unit,modes:[…]}
  perm_key text,                           -- maps to ljus/varme/las/larm/kamera/ladd
  primary key (device_id, capability, instance)
);
```

### 4.3 Device state (extension)

```sql
alter table public.device_state
  add column if not exists online boolean,
  add column if not exists last_seen_at timestamptz,
  add column if not exists source text,             -- 'hub','client','demo'
  add column if not exists quality text,            -- 'reported','assumed' (optimistic)
  add column if not exists seq bigint not null default 0;  -- monotonic per device, guards out-of-order writes
```

### 4.4 Commands (extension)

```sql
alter table public.device_commands
  add column if not exists idempotency_key text,
  add column if not exists status text not null default 'queued'
    check (status in ('queued','claimed','succeeded','failed','expired','rejected','cancelled')),
  add column if not exists actor_type text default 'user',   -- user|ai|automation|hub|integration
  add column if not exists actor_ref text,                   -- automation id, integration id …
  add column if not exists capability text,
  add column if not exists claimed_by text,
  add column if not exists lease_until timestamptz,
  add column if not exists attempts smallint not null default 0,
  add column if not exists expires_at timestamptz,
  add column if not exists result jsonb,
  add column if not exists error_code text,
  add column if not exists correlation_id uuid;             -- scene/automation/AI plan that produced it
create unique index if not exists device_commands_idem
  on public.device_commands (household_id, idempotency_key) where idempotency_key is not null;
create index if not exists device_commands_pending
  on public.device_commands (household_id, created_at) where status in ('queued','claimed');
```

The existing `done_at` is kept and is set on every terminal status. Old clients reading `done_at is null` behave as before.

### 4.5 Integrations

```sql
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('agir_hub','home_assistant','energy_meter','inverter','ev_charger','oauth_client')),
  name text not null,
  scopes text[] not null default '{}',
  secret_hash text,                        -- sha256 of the token; plaintext never stored
  secret_hint text,                        -- last 4 chars for the UI
  config jsonb not null default '{}',      -- non-secret settings
  status text not null default 'active' check (status in ('active','revoked')),
  last_seen_at timestamptz,
  version text,
  created_by uuid, created_at timestamptz not null default now(), revoked_at timestamptz
);
```

### 4.6 Automations, executions, scenes

```sql
create table public.automations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  legacy_id text,                          -- id from household_state blob
  name text not null,
  enabled boolean not null default true,
  definition jsonb not null,               -- {triggers:[], conditions:[], actions:[], mode, cooldown_s} (Event doc §7)
  version integer not null default 1,
  priority smallint not null default 50,
  created_by uuid, updated_by uuid,
  grant_role text not null default 'agare',-- authority its commands run with (Security §3)
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (household_id, legacy_id)
);

create table public.automation_executions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  automation_id uuid not null references public.automations(id) on delete cascade,
  automation_version integer not null,
  trigger_event_id uuid,                   -- events.id
  dedupe_key text not null,                -- automation_id + trigger_event_id (or schedule slot)
  status text not null check (status in ('skipped','running','succeeded','partial','failed','blocked')),
  reason text,                             -- 'condition_false','cooldown','loop_guard','conflict','authz'
  plan jsonb, results jsonb,
  started_at timestamptz not null default now(), finished_at timestamptz,
  runner text not null,                    -- 'hub:<name>' | 'phone:<id>'
  unique (household_id, dedupe_key)
);

create table public.scenes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  legacy_id text,
  name text not null, icon text,
  targets jsonb not null,                  -- {device_legacy_id: {capability: value}}
  effects jsonb not null default '{}',     -- {alarm, eco, simulate, off_others}
  created_by uuid, created_at timestamptz not null default now(),
  unique (household_id, legacy_id)
);
```

### 4.7 Events

```sql
create table public.events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  type text not null,                      -- 'DeviceStateChanged', …
  schema_version smallint not null default 1,
  occurred_at timestamptz not null,        -- when it happened (source clock)
  recorded_at timestamptz not null default now(),
  source text not null,                    -- 'hub','client','edge','db'
  source_ref text,                         -- device legacy_id, automation id, user id
  actor_type text, actor_id uuid,
  correlation_id uuid, causation_id uuid,  -- causation = event that caused this one (loop guard)
  dedupe_key text,
  payload jsonb not null,
  category text not null default 'domain' check (category in ('domain','audit','system'))
);
create unique index events_dedupe on public.events (household_id, dedupe_key) where dedupe_key is not null;
create index events_hh_time on public.events (household_id, occurred_at desc);
create index events_hh_type_time on public.events (household_id, type, occurred_at desc);
```

Retention: `domain` events are kept 90 days, `audit` 2 years, `system` 14 days. Pruning is a scheduled function that deletes by `occurred_at`. It is configured in Phase 03 and needs explicit approval, since it deletes rows.

### 4.8 Energy

See Energy doc §3 for semantics.

```sql
create table public.energy_measurements (
  household_id uuid not null,
  source_id text not null,                 -- device legacy_id | 'meter:main' | 'solar:inv1' | 'home:estimate'
  measured_at timestamptz not null,
  metric text not null,                    -- 'power_w','energy_wh','import_wh','export_wh','soc_pct'
  value double precision not null,
  unit text not null,                      -- 'W','Wh','%'
  quality text not null check (quality in ('measured','estimated','calculated','forecast')),
  method text,                             -- 'device_report','p1_port','typical_load','integration'
  interval_s integer,                      -- for energy: length of interval it covers
  primary key (household_id, source_id, metric, measured_at)
);

create table public.energy_hourly (
  household_id uuid not null,
  hour timestamptz not null,               -- UTC start of hour
  source_id text not null,                 -- 'home' for whole-home rollup
  kwh_measured double precision not null default 0,
  kwh_estimated double precision not null default 0,
  kwh_export double precision not null default 0,
  coverage_s integer not null default 0,   -- seconds with data (0–3600)
  price_sek_kwh numeric(8,4),
  price_quality text,                      -- 'spot','typical'
  cost_sek numeric(10,4),
  primary key (household_id, hour, source_id)
);

create table public.energy_prices (
  price_area text not null, starts_at timestamptz not null, ends_at timestamptz not null,
  sek_per_kwh numeric(8,4) not null, source text not null default 'elprisetjustnu.se',
  fetched_at timestamptz not null default now(),
  primary key (price_area, starts_at)
);                                         -- not household-scoped: readable by authenticated

create table public.energy_tariffs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('spot_markup','grid_energy','grid_power','fixed_monthly','energy_tax','feed_in')),
  amount numeric(10,4) not null, unit text not null,   -- 'SEK/kWh','SEK/kW','SEK/month'
  schedule jsonb,                          -- time-of-use windows, months
  valid_from date not null, valid_to date,
  source text not null default 'user'      -- 'user','grid_operator_api'
);
```

### 4.9 AI

```sql
create table public.ai_actions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null, member_id uuid not null,   -- whose authority
  channel text not null,                   -- 'chat','voice','wall','suggestion'
  input_text text,                         -- kept 30 days, then nulled
  parser text not null,                    -- 'rules@<ver>' | 'llm@<model>'
  plan jsonb not null,                     -- ActionPlan (AI doc §3)
  status text not null check (status in ('planned','awaiting_confirmation','executing','done','partial','denied','cancelled','expired')),
  confirmation_expires_at timestamptz,
  results jsonb,
  created_at timestamptz not null default now(), finished_at timestamptz
);

create table public.ai_recommendations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  kind text not null,                      -- 'shift_load','schedule_suggestion','tariff','anomaly'
  title text not null, body text not null,
  evidence jsonb not null,                 -- references to energy_hourly / events used
  estimated_saving_sek numeric(10,2),      -- always labelled estimate
  proposed_plan jsonb,                     -- optional ActionPlan to accept
  status text not null default 'open' check (status in ('open','accepted','dismissed','expired')),
  created_at timestamptz not null default now(), decided_by uuid, decided_at timestamptz
);

create table public.ai_memory (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null, member_id uuid,          -- null = household-level fact
  fact text not null,                      -- 'Gästrummet kallas Ateljén'
  kind text not null,                      -- 'alias','preference','routine'
  approved_at timestamptz not null,        -- only approved facts are stored
  created_at timestamptz not null default now()
);
```

### 4.10 Notifications

```sql
alter table public.alerts
  add column if not exists severity text default 'info',  -- info|warning|critical
  add column if not exists event_id uuid,
  add column if not exists read_at timestamptz;
create table public.notification_prefs (
  household_id uuid not null, user_id uuid not null,
  category text not null, push boolean not null default true,
  quiet_from time, quiet_to time,
  primary key (household_id, user_id, category)
);
```

---

## 5. RLS model (summary; details in Security doc §2)

| Table | SELECT | INSERT / UPDATE / DELETE |
|---|---|---|
| properties, rooms, devices, device_capabilities, scenes | member | owner (RPC) |
| device_state | member | **hub only** (service role via `agir-hub`); members lose direct write after cut-over |
| device_commands | member | via `command_device()` RPC only; hub via edge function |
| automations | member | owner; `medlem` may edit automations that touch no `critical` device (checked in RPC) |
| automation_executions, events | member (audit events: owner) | system only |
| energy_* | member | hub/edge only; `energy_tariffs` owner |
| energy_prices | authenticated | edge only |
| ai_actions | the member who created it, plus owner | via `agir-ai` / `execute_plan()` |
| ai_memory | the member (own) + household facts for members | member approves own; owner approves household facts |
| integrations | owner (never returns `secret_hash`) | owner via RPC |

---

## 6. Migration strategy

```mermaid
flowchart LR
  A[M1 create tables + columns<br/>no behaviour change] --> B[M2 backfill from blob + constants<br/>idempotent]
  B --> C[M3 RPCs + new policies alongside old]
  C --> D[Client release: dual-write<br/>tables = source of truth]
  D --> E[M4 revoke direct writes<br/>device_commands, device_state]
  E --> F[Freeze blob fields<br/>never deleted]
```

| Step | Content | Reversible by |
|---|---|---|
| M1 | `create table if not exists` / `add column if not exists` only | Ignoring the new objects (no data depends on them yet) |
| M2 | Backfill `rooms`, `devices`, `automations`, `scenes`, `integrations` from `household_state.data` and the seed constants. Keyed on `(household_id, legacy_id)`, `on conflict do nothing`. | Truncating the *new* tables only |
| M3 | `authorize_action`, `command_device`, `activate_scene`, hub RPCs; new policies added next to old ones | `drop function` / `drop policy` of the new objects |
| M4 | `revoke insert on device_commands from authenticated` (and similar); the old permissive policies are dropped | Re-grant / re-create the policy (scripted in the same PR) |
| Freeze | Clients stop writing `automations`, `extra`, `haMap` into the blob | Re-enable writes in the client |

Backfill rules:
- A device's `legacy_id` is the string id used today in `device_state.device_id`, so the 80 existing `device_state` rows link without being rewritten.
- `household_hub_tokens.token` is copied to `integrations` as `secret_hash = sha256(token)`. The old table stays until every hub sends the new header (Security §5).
- `device_history` and `household_log` are **not** backfilled into `events`; they remain readable as history.

Data that is never migrated automatically: `door_codes` (already owner-scoped and correct), `camera_events`, `leads`.
