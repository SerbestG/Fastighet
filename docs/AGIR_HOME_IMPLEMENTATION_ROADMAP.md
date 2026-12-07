# Agir Home 2.0 — Implementation Roadmap (Phase 03+)

Status: **proposal for review**. Nothing starts until the owner approves. Every step that changes the production database or edge functions needs a separate, explicit go-ahead.

## 1. Order and rationale

Order is driven by risk, not by feature appeal:
1. **Close the authorization gap** (Security S1/S2). It is the only finding that lets a person do something they are not allowed to do.
2. **Make commands durable** (S5). Automations and the AI both depend on reliable commands.
3. **Turn the home into data.** Rooms, devices and capabilities are the foundation for everything after.
4. **One event log + one automation engine.**
5. **Energy in the cloud.**
6. **AI planning layer.**

```mermaid
gantt
  title Agir Home 2.0 — proposed sequence (calendar weeks are estimates)
  dateFormat  YYYY-MM-DD
  axisFormat  v%V
  section R1 Security
  authorize_action + command_device + client switch  :r1, 2026-12-14, 10d
  Revoke direct writes (M4)                           :r1b, after r1, 4d
  section R2 Commands
  Command lifecycle, hub claim/ack, hub v2            :r2, after r1, 10d
  section R3 Home as data
  rooms/devices/capabilities + backfill + snapshot    :r3, after r2, 12d
  section R4 Events & automations
  events table + projections                          :r4a, after r3, 7d
  shared automation engine + migration from blob      :r4b, after r4a, 14d
  section R5 Energy
  hub sampler + energy tables + summary RPC           :r5, after r4a, 12d
  section R6 AI
  plan/execute split (rules)                          :r6a, after r1, 7d
  agir-ai edge function (opt-in)                      :r6b, after r4b, 12d
  section Cross-cutting
  Tests in repo + GitHub Actions (task #12)           :x1, 2026-12-14, 5d
```

## 2. Releases

Each release lists its scope, its gate (what must be true before release), and how to roll it back.

### R0 — Foundations (parallel, no production impact)
- Tests in the repo plus GitHub Actions (open task #12): unit, typecheck, build, Playwright smoke against `vite preview`.
- Shared package skeleton `src/core/` (capabilities, plan types, evaluator interfaces). Pure code, imported by the app and the hub.
- Refactor `intents.ts` so `tolka()` **returns** an ActionPlan and a separate `execute()` runs it (AI-01). No behaviour change; t40/t9 must pass unchanged.
- **Gate:** CI green on the branch.
- **Rollback:** revert the commit.

### R1 — Server-side authorization (Security S1, S2, S3)
- M1 (additive columns on `device_commands`) + `authorize_action()` + `command_device()` + `activate_scene()` + `set_household_setting()`.
- Client: `enheter.ts` uses `rpc('command_device')` instead of `insert`; HybridAdapter asks `authorize_action` before local HA calls (DEC-05); alarm changes go through the RPC.
- M4 (separate approval): revoke direct `INSERT` on `device_commands`, direct writes on `device_state` and on alarm/automation fields of `household_state`.
- **Gate:**
  - security tests: a guest without `las` gets `AUTHZ_DENIED` through REST; a guest cannot change the alarm through REST; members still control what they are allowed;
  - t9, t40 and the smoke test pass;
  - 7 days with dual-path logging and no unexpected denials.
- **Rollback:** re-grant / re-create the old policies (scripted in the same migration PR); the client falls back to `insert` behind a flag.

### R2 — Durable commands
- Hub v2: `commands.claim` / `commands.ack`, local durable queue, `seq` on states, version header; add-on release.
- The edge function keeps the v1 `commands` action for old hubs.
- UI: command result (failed / offline) shown on the device sheet.
- **Gate:**
  - a fault injection test (kill the hub between claim and HA call) re-executes exactly once;
  - p95 command latency over the cloud is 2 s or less;
  - the Djurhuden 8 hub has run v2 for 7 days.
- **Rollback:** the hub add-on rolls back to v1; the v1 action is still served.

### R3 — Home as data
- M1 tables `properties`, `rooms`, `devices`, `device_capabilities`, `integrations`; M2 idempotent backfill from constants and the blob; `get_home_snapshot()`.
- App reads rooms and devices from the snapshot; `model.ts` constants are kept as the offline/demo seed.
- Owner UI to add rooms and devices without a deploy. The installer role (the `elektrikerkod` migration is folded in here).
- **Gate:**
  - the backfill produces the same device ids as `device_state` (80/80 rows link);
  - the demo home and Djurhuden 8 render identically (screenshot diff);
  - a new test household can be set up without code changes.
- **Rollback:** the app flag returns to constants; the new tables are ignored.

### R4 — Events and the automation engine
- `events` table, legacy projections (`household_log`, `device_history`, `alerts`), `events_since()`.
- `automations` + `automation_executions`; migration from `data.automations`, `schedules` and `buttons`; system automations for autolock, eco, smart charging and simulation.
- Hub uses the shared evaluator; the phone runner is fallback only.
- **Gate:**
  - replay tests: the same event stream gives the same executions;
  - loop guard and conflict tests;
  - the weekly summary is identical before and after the migration for a recorded week.
- **Rollback:** the hub flag returns to legacy `tick` logic; the blob remains the definition source (dual-written during R4).

### R5 — Energy in the cloud
- `energy_measurements`, `energy_hourly`, `energy_prices`, `energy_tariffs`; hub sampler (reusing `engine.ts`); `energy_summary()` / `energy_live()`.
- UI switches the source; the local log becomes a cache. Tariff entry form (owner).
- **Gate:**
  - over 48 h, hub totals and phone totals agree within 2 % for the same covered minutes;
  - the coverage display is correct across a simulated hub outage.
- **Rollback:** the UI flag returns to the local log.

### R6 — AI layer
- `ai_actions`, `ai_memory`, `ai_recommendations`; `agir-ai` edge function; server-side confirmations; opt-in setting; privacy policy update.
- **Gate:**
  - the AI safety tests (AI doc §9) all pass;
  - the shared phrase corpus gives the same plans from rules and LLM for simple commands;
  - the owner has approved the LLM processing location and the policy text.
- **Rollback:** the opt-in setting is switched off globally; rules-only remains.

### Later
- Whole-home meter (P1/HAN), solar and battery read-only, power-peak limiting.
- External integration API (`agir-api`, OAuth clients).
- Code splitting (audit finding 10).
- Partitioning `energy_measurements` past 200 households.

## 3. Dependencies on the owner

| Decision | Needed before |
|---|---|
| Approve the Phase 02 architecture (this set) | R0 |
| Apply migrations to production (each M-step separately) | R1, R3, R4, R5, R6 |
| `elektrikerkod` / installer role design (folded into R3) | R3 |
| LLM provider, processing location, privacy policy text | R6 |
| Retention/prune jobs (they delete rows) | R4/R5 |
| Price area per household (Djurhuden 8 and the apartment) | R5 |

## 4. Effort (rough, one developer)

| Release | Estimate |
|---|---|
| R0 | 3–5 days |
| R1 | 7–10 days |
| R2 | 7–10 days |
| R3 | 10–12 days |
| R4 | 15–20 days |
| R5 | 10–12 days |
| R6 | 10–15 days |

Total ≈ 12–17 weeks of focused work, assuming no hardware surprises.

## 5. Risks

| Risk | Mitigation |
|---|---|
| Old app versions in use (PWA caches) keep calling `insert` after M4 | Service worker update prompt; M4 only after 14 days with no legacy inserts logged |
| Old hub add-ons | Version header; the v1 protocol is kept until every active hub reports v2 |
| HA breaking changes | Pin the HA version per Agir Hub release; contract tests on recorded HA states |
| Backfill mismatch | Idempotent, keyed on legacy ids; dry-run report before applying |
| Scope creep in R4 | The automation schema covers today's features first; new trigger types come later |
