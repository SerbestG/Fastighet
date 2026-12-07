# Agir Home 2.0 — Release 1: Security Hardening & Server-Side Authorization

Status: **implemented on the development branch and tested locally. NOT applied to production and NOT deployed.**
Every production step below needs explicit owner approval (see §9).

Source of truth: `docs/AGIR_HOME_SECURITY_ARCHITECTURE.md` §2 (authorize_action), `docs/AGIR_HOME_DATABASE_ARCHITECTURE.md` §4.4 (command lifecycle), `docs/AGIR_HOME_EVENT_ARCHITECTURE.md` §5 (claim/ack).

---

## 1. What was wrong (production as of 2026-12-07)

Permissions existed only in the app (`tillats()` in `src/state/store.ts`). The database checked only "is a member of the household". Anyone with a valid login and a member row could call the Supabase API directly and get around the UI.

| # | Hole in production | Consequence |
|---|---|---|
| V1 | `device_commands` INSERT allowed for any member | A guest without `las` could insert `{device_id:'k1', patch:{on:false}}`; the runner phone or hub executed it, so the **door unlocks** |
| V2 | `household_state` UPDATE allowed for any member, with the whole settings blob writable | A guest writes `alarm:"off"`; the owner's Home Assistant phone mirrors it, so the **real alarm is disarmed** |
| V3 | Same | A guest edits `automations` / `schedules` (for example "lås upp kl 03") or the device map `haMap` (remaps a "lamp" to `lock.front_door`, after which "turn off the lamp" unlocks the door) |
| V4 | `device_state` INSERT/UPDATE allowed for any member | Anyone could fabricate "locked" / "alarm on" status shown to the whole household |
| V5 | Hub `commands` returned every pending row and marked it done | The hub executed whatever any member inserted, with no re-check (including members whose access had expired) |
| V6 | Hub auto-disarm on "someone came home" | A **guest's** presence alone could disarm the alarm |
| V7 | `TRUNCATE` granted to `authenticated` (Supabase default) | TRUNCATE is not subject to RLS |
| V8 | `join_household` | Unlimited guesses at the 6-character invite code |
| V9 | Confirmation for unlock/disarm | Only a closure in the client; nothing server-side, no expiry, no binding, no replay protection |

## 2. What R1 implements

### 2.1 One server-side authorization decision

`agir_authorize(household, user, device, patch, channel)`, plus `agir_authorize_alarm(...)` for the alarm, is the only place a device command is decided. It runs inside the database (SECURITY DEFINER, `search_path=''`) and checks:

| Check | How |
|---|---|
| Identity | `auth.uid()` from the JWT; anonymous callers are denied |
| Household membership | A member row exists **and has not expired** (`expires_at`) |
| Device belongs to the household | `public.devices` registry (built-in placements, owner-added `extra`, and the owner's `haMap` binding) |
| Device kind and the permission it needs | `agir_classify`: light, strip, dimmable plug → `ljus`; heat → `varme`; charger → `ladd`; lock unlock → `las`; alarm → `larm`; unknown kinds → owner only. **A device bound to an HA `lock.*` or `alarm_control_panel.*` entity is treated as a lock or alarm whatever its registered kind** (remap protection). |
| Role | `agare` always passes the permission check; other roles use `perms` |
| Command validity | Only `on`/`value`/`tone`/`mode`/`charging` keys, with the right types and ranges |
| Current security state | Unlocking while the alarm is `full` also requires `larm` |
| Channel | `app` · `ai` · `wall` · `voice` · `automation` · `presence` (see 2.3) |
| Critical operation | Unlock and disarm return `confirm`: a server-issued confirmation is required |

The decision is `allow`, `confirm` or `deny`, with a machine-readable reason. Denials are returned as `{ok:false, error, reason}` (not raised) so the audit row in `security_events` is committed.

### 2.2 Server-validated confirmations (unlock and disarm)

1. The user confirms in the UI (the new dialog `src/components/Bekrafta.tsx`, or Agir's own confirm button).
2. The client calls `request_confirmation(household, device, patch, channel)`. The server re-runs the full authorization and inserts a row in `command_confirmations` bound to **user, household, device, operation, exact command hash (md5 of device|op|patch), channel**, with `expires_at = now() + 60 s`.
3. The client calls `command_device(..., p_confirmation)` or `set_alarm_mode(..., p_confirmation)`. The confirmation is consumed atomically (`UPDATE … WHERE used_at IS NULL AND expires_at > now() AND every binding matches`).

Clients cannot read or write `command_confirmations` (no grants, no policies). A confirmation is single-use. Using it for a different user, device, operation, command or channel, or after 60 s, returns `CONFIRMATION_INVALID`. There is a limit of 10 confirmations per user per minute.

### 2.3 Channels: wall panel, voice, Agir, automations

| Channel | Unlock / disarm |
|---|---|
| `app` | Allowed with a confirmation |
| `ai` (Agir) | Allowed only with a confirmation **issued for the `ai` channel**; Agir acts with exactly the member's permissions |
| `wall` (Agir Wall), `voice` | **Always denied** ("Lås upp och larma av i appen i din telefon") |
| `automation` (schedules, automations, timers, scenes run by the runner) | **Always denied**; locking and arming are allowed |
| `presence` (arrive-home) | Disarm only when auto-presence is on, the caller is an owner or adult with `larm`, **and** a member who may disarm has been registered home in the last 15 minutes. A guest arriving never qualifies. |

### 2.4 Device state integrity

New columns on `device_state` separate:

| State | Column / value |
|---|---|
| Requested (authorized, waiting for the device) | `requested`, `requested_at`, `requested_by`, `last_command_id` |
| Confirmed (from trusted device feedback) | `confirmed = true`, `source = 'hub'`. **Only `hub_report_states` (service role) can set it.** |
| Last known | `state` (same meaning as before, so the UI is unchanged), with `source` ∈ `hub` / `client` / `simulated` / `legacy` |
| Offline | `online`, `last_seen_at` |
| Failed command | `last_error`; the command row has `status = 'failed'` and `error_code` |

`device_commands` now has a lifecycle: `status`, `idempotency_key` (unique per household), `channel`, `op`, `authorized_at`, `expires_at` (60 s for critical commands, 10 min otherwise), `claimed_by`, `claimed_at`, `attempts`, `error_code`. Statuses are queued → claimed → succeeded / failed, plus expired / rejected.

Client writes go through `report_device_state`, which:
- never sets `confirmed`;
- refuses the alarm (only `set_alarm_mode` changes it);
- for demo devices, authorizes each changed field as if it were a command, so critical transitions are refused (`requires_command`);
- for real devices, accepts reports only from an owner or adult who may control the device, and only while no hub is active.

### 2.5 No bypass paths

| Path | Closed by |
|---|---|
| Direct table writes (PostgREST) | Migration 2 drops the member INSERT/UPDATE policies on `device_commands` and `device_state` and revokes INSERT/UPDATE/DELETE. `devices`, `security_events`, `command_confirmations` and `join_attempts` are not writable by clients. |
| The settings blob (`household_state`) | Guard trigger (SECURITY INVOKER, so it sees the real caller role). `alarm` and `hubSeen` cannot be changed by any client. `extra`, `haMap`, `place` and `hem` are owner-only. `automations`, `schedules`, `buttons`, `customScenes`, `autoNarvaro`, `region` and `simulera` need an owner or adult. `comfort` and `ecoSank` need `varme`. Runner fields need an owner or adult and cannot override an active hub. Blocked keys are silently restored (so a normal save of other keys still works) and logged as `state_change_blocked`. |
| Hub | The edge function calls `hub_claim_commands` (service role only, own household only). It hands out only `authorized_at`-stamped rows still inside their window, and **re-authorizes the original requester at claim time**: expired membership or revoked permission marks the command `rejected`. Hub ack goes through `hub_ack_commands`; runner bookkeeping goes through `hub_set_runner`, which merges only runner keys so a heartbeat can never write back a stale alarm. On arrival the hub disarms only if someone home has `kanLarma`. |
| Runner phone | `claim_device_command` (owner or adult only) re-authorizes the requester. `complete_device_command` is accepted only from the phone that claimed. |
| Automations, AI | Same `command_device` / `set_alarm_mode` path with their channel; same decision function |
| Replays | Single-use confirmations; `idempotency_key` returns the original command (`replayed: true`) and creates nothing; a key reused by another user gives `CONFLICT`; 60 s command windows; rate limit of 30 commands per 10 s per user |
| TRUNCATE | Revoked from anon and authenticated on all public tables, and from default privileges |
| Invite-code guessing | 10 wrong codes per 15 minutes per account, then refused; attempts are recorded |
| Internal helpers | `agir_*` functions: EXECUTE revoked from public, anon and authenticated |

### 2.6 Audit

`security_events` (readable by the owner only): `command_denied`, `alarm_denied`, `confirmation_denied`, `confirmation_invalid`, `critical_command`, `alarm_disarmed`, `command_revoked_at_claim`, `state_change_blocked`, `state_report_rejected`, `member_added`, `member_changed`, `member_removed`.

### 2.7 Client, hub and edge function

- **Store** (`src/state/store.ts`):
  - When the phone is in a household, `setDevice`/`setMany` unlocks and `setAlarm` go through a server **gate** (`setGrind`): dialog → `request_confirmation` → command → the local action only after the server's OK, with the reason shown otherwise.
  - Channel tracking: `medKanal`, `aktuellKanal`. System actions count as `automation`, Agir as `ai`, the wall panel as `wall`, and arrive-home as `presence`.
  - Guests and children no longer try to become the runner.
  - Without a household (demo / single phone) behaviour is unchanged.
- **Cloud sync** (`src/cloud/enheter.ts`):
  - all writes use the RPCs;
  - rejected state reports re-fetch the household's truth;
  - the runner claims commands before executing and reports completion;
  - a phone that reaches a lock itself claims the command, so the hub does not execute it twice.
- **Agir** (`src/agir/intents.ts`): runs on the `ai` channel; its confirm button passes the confirmation flag. It no longer claims success before the server answers.
- **Wall** (`src/screens/Vagg.tsx`): marks the `wall` channel while open.
- **Join** (`src/cloud/index.ts`): handles the new NULL reply for a wrong invite code.
- **Hub** (`hub/main.ts`, bundled to `public/agir-hub.mjs` and the add-on): acknowledges every command; does not execute commands that have expired; disarms on arrival only for a member who may disarm.
- **Edge function `agir-hub`**: the source is now in the repo at `supabase/functions/agir-hub/index.ts` (R1 version, based on production v7). **Not deployed.**

## 3. Modified and new files

New:

| File | Purpose |
|---|---|
| `agir-home/supabase/migrations/20261208100000_r1_security_foundation.sql` | Migration 1 (additive): tables, columns, decision functions, RPCs, hub RPCs, triggers, grants, registry backfill |
| `agir-home/supabase/migrations/20261208100100_r1_security_enforcement.sql` | Migration 2: close the direct write paths, settings guard, TRUNCATE, join rate limit |
| `agir-home/supabase/rollback/20261208100000_r1_security_foundation.down.sql` | Rollback 1 (keeps tables and data) |
| `agir-home/supabase/rollback/20261208100100_r1_security_enforcement.down.sql` | Rollback 2 (restores the exact pre-R1 policies) |
| `agir-home/supabase/baseline/00_supabase_stubs.sql` | LOCAL TEST ONLY: roles, `auth.uid()` from JWT claims, realtime and storage stubs |
| `agir-home/supabase/baseline/01_production_2026-12-07.sql` | Faithful copy of the 15 applied production migrations (policy and function hashes verified equal to production) |
| `agir-home/supabase/tests/security.sql` | 116 tests at the database boundary |
| `agir-home/supabase/tests/run-security-tests.sh` | Builds a throwaway local DB and runs them; exits non-zero on any failure |
| `agir-home/supabase/tests/security-results.txt` | Output of the last run |
| `agir-home/supabase/functions/agir-hub/index.ts` | Edge function source, R1 version (not deployed) |
| `agir-home/src/components/Bekrafta.tsx` | Confirmation dialog |
| `agir-home/tests/registry.test.ts` | The server's built-in device list must equal the app's `PLACEMENTS` |
| `docs/AGIR_HOME_R1_SECURITY_REPORT.md` | This report |

Modified:
- `agir-home/src/state/store.ts`
- `agir-home/src/cloud/enheter.ts`
- `agir-home/src/cloud/index.ts`
- `agir-home/src/agir/intents.ts`
- `agir-home/src/agir/smart.ts` (the `Narvaro.kanLarma` field)
- `agir-home/src/screens/Vagg.tsx`
- `agir-home/src/App.tsx`
- `agir-home/src/styles.css`
- `agir-home/hub/main.ts`
- `agir-home/public/agir-hub.mjs` and `agir-hub-addon/agir_hub/agir-hub.mjs` (generated hub bundle)

## 4. Database migration proposals

| Order | File | Type | Data impact | Old clients after applying |
|---|---|---|---|---|
| 1 | `20261208100000_r1_security_foundation.sql` | Additive. 4 new tables; nullable or defaulted columns; functions; 2 triggers; registry backfill (inserts only) | None deleted or changed. Existing `device_commands` rows get `status='queued'` with `authorized_at = NULL`, **so they are never handed to the R1 hub**. Old rows are already cleaned daily by the existing cron. | Keep working unchanged |
| 2 | `20261208100100_r1_security_enforcement.sql` | Removes 4 permissive policies; revokes write and TRUNCATE privileges; adds the guard trigger; replaces `join_household` | None deleted | Old clients can no longer send commands or report state directly, and their alarm/automation writes to the blob are ignored for keys they may not change. **The R1 client must be live first.** |

Dependencies:
- Migration 2 requires Migration 1.
- The R1 client requires Migration 1, because the RPCs must exist.
- The R1 edge function requires Migration 1.
- Migration 2 requires the R1 client and the R1 edge function.

Neither migration has been applied anywhere except the local test database.

## 5. API changes

New RPCs for clients (role `authenticated`):

| RPC | Returns |
|---|---|
| `authorize_device_command(p_household, p_device, p_patch, p_channel='app')` | Decision only, no side effects (UI hints) |
| `request_confirmation(p_household, p_device, p_patch, p_channel='app')` | `{ok, confirmation_id, expires_at, op}`. Use `p_device='alarm'`, `p_patch={"mode":"off"}` for disarm. |
| `command_device(p_household, p_device, p_patch, p_idempotency_key, p_channel, p_confirmation, p_client)` | `{ok, command_id, status: queued or succeeded (demo), simulated, expires_at, replayed}` |
| `set_alarm_mode(p_household, p_mode, p_idempotency_key, p_channel, p_confirmation, p_client)` | `{ok, command_id, mode, replayed}` |
| `report_device_state(p_household, p_rows, p_client)` | `{ok, accepted, rejected:[{device_id, reason}]}` |
| `claim_device_command(p_household, p_command_id)` | `{ok, device_id, patch}` (runner phone) |
| `complete_device_command(p_household, p_command_id, p_ok, p_error)` | `{ok}` |

Errors: `UNAUTHENTICATED`, `AUTHZ_DENIED` (+ reason), `DEVICE_NOT_FOUND`, `VALIDATION`, `CONFIRMATION_REQUIRED`, `CONFIRMATION_INVALID`, `CONFIRMATION_NOT_NEEDED`, `CONFLICT`, `RATE_LIMITED`, `NOT_CLAIMABLE`, `EXPIRED`, `NOT_FOUND`.

New RPCs for the hub (role `service_role`, only through the `agir-hub` edge function, which resolves the hub token to one household): `hub_claim_commands`, `hub_ack_commands`, `hub_report_states`, `hub_presence`, `hub_set_runner`.

Changed:
- `join_household`: a wrong code returns NULL instead of raising, and attempts are rate-limited.
- Edge function `agir-hub`:
  - `commands` now returns `{id, device_id, patch, op, expires_at}`;
  - new `ack` action;
  - `states` writes confirmed state;
  - `presence[].kanLarma`;
  - claim/heartbeat/release are atomic.

Removed: direct INSERT/UPDATE/DELETE on `device_commands` and `device_state` for clients (Migration 2).

## 6. Test results (2026-12-07)

| Suite | Result |
|---|---|
| **Security tests at the DB boundary** (`supabase/tests/run-security-tests.sh`, baseline + both migrations) | **116 / 116 pass** (`supabase/tests/security-results.txt`) |
| Negative control: same tests with only Migration 1 (no enforcement) | 38 fail, as expected. Shows the tests detect the open paths rather than passing trivially. |
| Rollback round-trip (apply 1+2, roll back 2+1) | Policies and functions byte-identical to production (md5 `fc8a0417…` / `6b5eff14…`) |
| Unit tests `npm run test:unit` | 19 / 19 pass (incl. 2 new registry-sync tests) |
| `tsc --noEmit` + `vite build` + hub bundle | Pass |
| Browser E2E `agir-2.0.cjs` / `smoke.cjs` (30 pages, 321 taps) / `webbplats.cjs` | All OK / no errors / 28 OK, 0 fail |

Required scenarios. All are executed as the `authenticated` or `service_role` database roles with JWT claims, exactly as PostgREST does.

| Required scenario | Tests |
|---|---|
| Guest attempting to unlock a door | 1.1–1.7 (RPC, confirmation, direct INSERT/UPDATE, via AI, remap attack, no surviving command) |
| Guest attempting to disarm an alarm | 2.1–2.7 (RPC, blob write, internal function, fake presence, confirmation, other modes) |
| Unauthorized automation modification | 3.1–3.6 (UPDATE, upsert, audit, home location, adult remap, fake hub heartbeat) |
| Unauthorized device-state manipulation | 4.1–4.9 |
| Direct API authorization bypass | 5.1–5.15 |
| Expired household membership | 6.1–6.6 (including a command queued before expiry and refused at hub claim) |
| Unauthorized hub commands | 7.1–7.10 |
| Unauthorized AI commands | 8.1–8.10 |
| Replayed sensitive commands | 9.1–9.11 |
| Cross-household access | 10.1–10.8 |
| Legitimate workflows still work | 11.1–11.25 (lamps, locking, arming, confirmed unlock → hub → ack → confirmed state, failure reporting, confirmed disarm, presence disarm, settings edits, runner phone, remap protection, audit, joining, rate limit) |

## 7. Acceptance criteria

| Criterion | Status |
|---|---|
| All critical commands have server-side authorization | ✅ Unlock and disarm (and every device command) are decided in the DB; direct writes are revoked (Migration 2) |
| Guest permissions are enforced | ✅ Sections 1–5 and 11.1–11.5 |
| Sensitive actions require valid authorization and confirmation | ✅ Sections 8 and 9 |
| States cannot be fabricated by unauthorized clients | ✅ Section 4; `confirmed` is hub-only |
| The hub cannot bypass security | ✅ Section 7; claim-time re-authorization; household-scoped |
| AI and automations use the same authorization model | ✅ The same RPC and decision function; channel rules |
| Security tests pass | ✅ 116 / 116 |
| Legitimate workflows still function | ✅ Section 11 + unit + E2E. Caveat: the client against a real Supabase is not yet integration-tested (see R-6). |

## 8. Remaining risks (not solved in R1)

| # | Risk | Severity | Recommendation |
|---|---|---|---|
| R-1 | **Home Assistant long-lived tokens on phones** (`localStorage`). Anyone holding that token controls HA directly; that is outside Agir's authorization. | High | R2: HA token only on the hub; phones control real devices only through commands. |
| R-2 | **Invite code = full adult.** A 6-character hex code (16.7 M) gives role `vuxen` with all permissions. The rate limit is per account, and accounts are free to create. | High | R2: longer, expiring single-use invite links; default role `gast` or owner approval. |
| R-3 | A confirmation proves an explicit in-app action, **not the person**: a stolen session token could request and use one. | Medium | R2: step-up (PIN or WebAuthn/biometric) for unlock and disarm. |
| R-4 | `camera_events` / `room_photos` DELETE and `device_history` INSERT are still open to any member (evidence deletion; fabricated history feeding habit suggestions). `member_presence.source` is self-declared. | Medium | R2 policies: delete owner-only; history only via RPC. Presence cannot disarm by itself (§2.3). |
| R-5 | Between Migration 1 and Migration 2 production is still as open as today. Old app versions stop being able to send commands after Migration 2. | Medium | Follow the order in §9; force a PWA update before Migration 2. |
| R-6 | The client-side gate is covered by type checks, unit and E2E tests in demo mode, and the DB tests, but **not by an end-to-end run against a live Supabase project**. | Medium | Run on a Supabase branch (staging) before production (checklist step 3). |
| R-7 | The hub token grants full control of its household's real devices (trusted device by design). There is no token rotation UI. | Medium | R2: rotation and revocation; hub token scoped per hub. |
| R-8 | `security_events` and `join_attempts` have no retention job. | Low | Add a cron cleanup (for example 365 d / 30 d). |
| R-9 | Rate limits are simple per-user counters (30 commands per 10 s; 10 confirmations per minute; 10 join failures per 15 min). | Low | Tune from production metrics. |
| R-10 | The R1 hub fails closed: until the R1 edge function is deployed it receives no `kanLarma`, so it **does not auto-disarm on arrival** (it still turns lights on and logs why). | Low (safe direction) | Deploy the edge function and the hub update together. |

## 9. Production migration checklist (each ⛔ step needs explicit owner approval)

1. ☐ Review this report, both migrations and both rollback files.
2. ☐ Back up: confirm Supabase point-in-time recovery is on, and take a schema + data dump of `public` (read-only).
3. ☐ ⛔ **Staging**: create a Supabase branch. Apply Migration 1, then 2. Run `tests/security.sql` there; the branch only, because it creates fixture users. Then try the R1 client against the branch.
4. ☐ ⛔ **Apply Migration 1 to production** (`20261208100000_r1_security_foundation.sql`). Check:
   - `get_advisors`;
   - `select count(*) from devices` (about 21 per household);
   - the app still works.
5. ☐ ⛔ **Deploy the `agir-hub` edge function** from `supabase/functions/agir-hub/index.ts`, then update the hub (`public/agir-hub.mjs` / Home Assistant add-on).
6. ☐ ⛔ **Deploy the R1 web app** (Vercel production). Wait until active phones run it; the service worker updates on next open. Watch `security_events` and the edge function logs.
7. ☐ ⛔ **Apply Migration 2 to production** (`20261208100100_r1_security_enforcement.sql`).
8. ☐ Smoke test with real roles:
   - the owner unlocks (with confirmation);
   - a guest is refused;
   - the wall panel refuses unlock;
   - the hub executes and acknowledges;
   - the alarm is armed and disarmed.
9. ☐ Watch `security_events` for 48 h: unexpected `state_change_blocked` or `state_report_rejected` would indicate a client path that was missed.

### Rollback

- **After Migration 2 only:** run `supabase/rollback/20261208100100_r1_security_enforcement.down.sql`. It restores the exact previous policies, grants and `join_household`. TRUNCATE is deliberately **not** re-granted, since nothing uses it. This is needed only if old clients must keep working; the R1 client works with or without Migration 2.
- **Full rollback:**
  1. Redeploy the previous web app.
  2. Redeploy edge function v7 (the code is in production history).
  3. Run rollback 2, then rollback 1.

  Rollback 1 removes all R1 functions and triggers but **keeps** the new tables and columns, so no data (including the audit log) is lost. Dropping those tables is optional and needs separate approval.
- Verified locally: after both rollbacks, policies and functions are identical to production.
