# Agir Home – Release 1: staging validation report

Date: 2026-12-07 · Branch: `claude/exciting-hamilton-onhtmp` · R1 code commit: `678b9e3` (staging fixes in `8aedfd2`, release-gate fix in `04ee473`)

**Status: release gate staging validation COMPLETE. All suites pass on staging, the UI suites in 5 consecutive valid runs. Production has not been touched. Waiting for explicit approval before any production step.**

Production preflight (Vercel isolation, hub rollout, checksums): `AGIR_HOME_R1_PRODUCTION_PREFLIGHT.md`.

## 1. Staging environment

| | |
|---|---|
| Supabase staging branch | `r1-staging`, project ref **`tsamgmiwvdcvwpdetexo`** (parent `owbfmtzlcbezfhpheyje`) |
| How isolation was confirmed | The branch ref is checked before every operation. Every SQL write is guarded by `inet_server_addr()` (staging host `2a05:d016:c4a:9700:…`, production `2a05:d016:2b6:b300:…`). Every test script refuses a URL that contains the production ref. |
| Web app (staging) | Separate Vercel project `agir-home-r1-staging`, `https://agir-home-r1-staging.vercel.app`, built with `--mode staging`. It talks only to the staging ref (see section 9). |
| Hub | Real R1 hub bundle (`agir-home/hub`) against a mock Home Assistant, with the staging cloud URL and a staging hub token |

## 2. Migrations applied (staging only), in order

| # | Migration name on staging | Purpose |
|---|---|---|
| 1 | `r1_security_foundation` | Migration 1: RPCs, `devices`, `security_events`, confirmations, `join_attempts`, triggers. Applied first and tested with the real app before migration 2. |
| 2 | `r1_security_enforcement` | Migration 2: removes the direct write policies and grants, adds the guard trigger, rate-limits `join_household`, revokes TRUNCATE |
| 3 | `r1_rollback_enforcement` | Rollback test: `supabase/rollback/*enforcement.down.sql` |
| 4 | `r1_rollback_foundation` | Rollback test: `supabase/rollback/*foundation.down.sql` |
| 5 | `r1_security_foundation_reapply` | Roll-forward: migration 1 again (idempotent) |
| 6 | `r1_security_enforcement_reapply` | Roll-forward: migration 2 again |
| 7 | `r1_security_foundation_lockstate` | Release gate: the lock-state triggers added to migration 1 (section 4.3) |
| 8 | `r1_security_foundation_lockstate_grants` | Release gate: revokes on the two new trigger functions |
| 9 | `r1_gate_rollback_enforcement` | Release gate rollback test: enforcement down file |
| 10 | `r1_gate_rollback_foundation` | Release gate rollback test: foundation down file (now including the lock-state triggers) |
| 11 | `r1_security_foundation_reapply` | Release gate roll-forward: the complete current migration 1 file |
| 12 | `r1_security_enforcement_reapply` | Release gate roll-forward: the complete migration 2 file |


Migrations 7 and 8 are the new part of `20261208100000_r1_security_foundation.sql`, applied on their own because the rest of that file was already on staging. In production the whole file is applied in one step, so they are not separate migrations there.

**End state on staging:** R1 fully applied, including the gate fix. Migrations 11 and 12 are the two committed files exactly as they will be applied in production (only the staging host guard and the comments differ), so the final staging schema was built from the release files themselves.

## 3. Deployment status

| Component | Staging | Production |
|---|---|---|
| `agir-hub` edge function | R1, version 12 (redeployed from `supabase/functions/agir-hub/index.ts` after the rollback test; the code is unchanged by the gate fix) | **untouched**: v7, ezbr `13cade3e…` |
| `agir-push`, `agir-turn` | unchanged | untouched (v2 and v1) |
| Hub bundle | Rebuilt from `hub/main.ts` (`public/agir-hub.mjs`, `agir-hub-addon/agir_hub/agir-hub.mjs`) and running against staging | not applicable (installed per home; not updated) |
| Web app | `agir-home-r1-staging` deployment `dpl_E6Y3B5aruiauXTPGtX46Ve8KSi39` (commit `04ee473`) | **untouched** |
| Database | R1 migrations 1 and 2 + gate triggers | **untouched**: 15 migrations, none from R1. 39 policies, no R1 functions, tables or triggers. Re-verified read-only after the gate runs. |

## 4. Release gate: the lock-state display bug (W1)

### 4.1 Symptom

A phone that is not the active Home Assistant runner sometimes showed the front door in the opposite state to the lock's confirmed state. Once it did, the action came from the wrong state: a tap meant to lock opened the unlock confirmation (UI runs U7/U8).

### 4.2 Root cause

There were several faults. Together they let a requested state stand in for the lock's real state, and let an older answer overwrite a newer one.

1. **Optimistic apply on a phone that can't reach the lock.** `setDevice` (and `kritiskEnhet` for unlocks) applied `on: true/false` locally as soon as the command was sent. On a non-runner phone the lock is driven by the hub, so the shown state was a guess before the hub acknowledged anything.
2. **That guess was reported to the cloud.** The sync `sink()` skipped the "only the runner reports real devices" guard, because the remote phone's Home Assistant adapter is the demo adapter (`isDemo()` is true for every id). The phone sent its optimistic `k1` state. The server correctly rejected it (`not_trusted`).
3. **The rejection triggered an unordered refetch.** On rejection the client ran `hamta()`, a plain `select` on `device_state`. Its answer could arrive after a newer realtime update and overwrite it. The phone then kept the older (opposite) state until the next change. This is why the bug was intermittent and timing-dependent.
4. **Auto-lock on a phone that can't reach the lock.** The remote phone scheduled its own 2-minute auto-lock and history entry for a lock it does not control. This produced extra local state flips.
5. **The server had no ordering.** A delayed or duplicated report (hub retry, network delay) could overwrite a newer confirmed state.
6. **The hub reported a commanded state as confirmed.** `hub/main.ts` `set()` reported the lock's new state right after the Home Assistant service call returned, before Home Assistant reported the lock had actually moved. A slow or jammed lock was briefly "confirmed" in the wrong state.
7. **The action label came from the cached state.** The unlock decision used whatever the phone showed, with no re-check against the authoritative state.

The server-side security model was never bypassed. Every unlock still needed a server-issued confirmation, and nothing unauthorized reached Home Assistant. The bug was a display and intent bug.

### 4.3 Exact code changes (commit `04ee473`)

| File | Change |
|---|---|
| `agir-home/src/state/store.ts` | New state that is not persisted or shared: `moln` (per-device cloud metadata: `confirmed`, `source`, `online`, `requested`, `requestedAt`, `version`, `lastError`, `lastCommandId`) and `begart` (this phone's pending requests with a 90 s timeout and command id).<br>New helpers: `riktigtLas`, `fjarrEnhet`, `lasLage` (`last`/`olast`/`laser`/`laserUpp`/`okant`/`offline` plus last-known `senast`), `lasVisning` (label, status, action), `tryckLas`, `begar`/`begaranKommando`/`slappBegaran`/`stamBegaran`.<br>`optimistic()` never applies `on` for a real lock; it records a request instead.<br>`applyRemoteDevice` ignores rows older than the one it has; it ends a pending request when its command failed or was superseded.<br>`kritiskEnhet` refetches the lock state and requires a confirmed `last` both **before** and **after** the confirmation dialog.<br>No auto-lock or local "Ytterdörren låstes" entry on a phone that can't reach the lock. |
| `agir-home/src/cloud/enheter.ts` | Reads `confirmed, source, online, requested, requested_at, updated_at, last_command_id, last_error`. All rows go through `visa()`, which orders by `max(updated_at, requested_at)`, so a slow fetch can no longer overwrite a newer realtime row.<br>`sink()` never reports a Home Assistant device unless this phone is the runner, sees the device itself, and no hub is active.<br>A rejected command ends the pending request.<br>`grind.uppdatera` gives the confirmation flow a fresh read. |
| `agir-home/src/screens/Hem.tsx`, `Vagg.tsx`, `PlanScreens.tsx`, `Meny.tsx`, `components/DeviceSheet.tsx` | Door tile, plan switch, menu and device sheet use `lasVisning`/`tryckLas`. Labels: "Ytterdörren är låst. Tryck för att låsa upp", "… är olåst. Tryck för att låsa", "… låses. Väntar på att låset bekräftar", "… låses upp. Väntar på att låset bekräftar. Tryck för att låsa", "Ingen kontakt med ytterdörren (senast …)", "Ytterdörrens läge är inte bekräftat". |
| `agir-home/src/agir/intents.ts` | Agir answers the door question from `lasLage` and refuses an unlock unless the lock is confirmed locked. |
| `agir-home/hub/main.ts` (+ rebuilt `public/agir-hub.mjs`, `agir-hub-addon/agir_hub/agir-hub.mjs`) | `set()` no longer writes or reports a lock's state after the service call. Only Home Assistant's state event confirms it. |
| `agir-home/supabase/migrations/20261208100000_r1_security_foundation.sql` | `agir_device_state_order` (BEFORE UPDATE on `device_state`): a report observed earlier (`state.changedAt`) than the stored state is ignored. A stored time more than 5 min in the future is not trusted. `requested` is cleared only when the device itself reports the requested state.<br>`agir_command_finished` (AFTER UPDATE OF status on `device_commands`): a failed, expired or rejected command clears the `requested` it set and records `last_error`.<br>Both functions are revoked from `public`, `anon` and `authenticated`. |
| `agir-home/supabase/rollback/20261208100000_r1_security_foundation.down.sql` | Drops both triggers and functions |

How each requirement is met:

| Requirement | How |
|---|---|
| Never optimistically update the confirmed lock state before hub acknowledgement | `optimistic()` strips `on` for real locks; the hub no longer reports a commanded state |
| Separate requested, confirmed and last-known state in the UI | `begart`/`moln.requested` (requested), `moln.confirmed`/`source` (confirmed), `lasLage().senast` (last known) |
| Non-runner phones never submit Home Assistant device-state reports | `sink()` guard; enforced server-side by `not_trusted`; checked by LK25 |
| Stale or delayed reports never overwrite newer confirmed state | Client: `visa()` ordering. Server: `agir_device_state_order`. Tests 12.1, 12.2, 12.4, 12.12, LK20, LK21 |
| Explicit pending, offline or unknown state | `laser`/`laserUpp`, `offline` ("Ingen kontakt"), `okant` ("inte bekräftat") |
| Action and confirmation use the latest authoritative state | `tryckLas` and `kritiskEnhet` re-read the lock state before and after the dialog |
| Never infer "unlocked" from a lock command | Only a hub report (or the runner phone's own Home Assistant) changes `on` |

### 4.4 New regression tests

**Database boundary, `supabase/tests/security.sql` section 12 (14 tests, 12.1–12.14).** They cover:
- a delayed (older) hub report
- a duplicated report
- an unlock request that is recorded as requested, never as the state
- a stale report matching the request
- a newer report confirming and clearing the request
- a failed lock command
- an expired command (hub offline)
- concurrent lock and unlock, with unlock without confirmation still refused
- a phone report while the hub runs (`not_trusted`)
- an older phone report against a newer hub state
- the runner-phone report shown only as last known
- a future-dated stored state

**UI with two real browser phones, `tests/staging/r1-lock-ui.cjs` (25 checks, LK1–LK25).** Owner and adult phones, neither one the runner, against the Vercel staging build, the real hub and the mock Home Assistant (extended with `/__delay`, `/__fail`, `/__jam`, `/__set`):

| Area | Checks |
|---|---|
| Multiple phones on the same lock | LK1, LK4, LK6, LK12, LK14, LK19, LK21 |
| Active vs non-active runner | LK25 (no lock report from a non-runner phone and none rejected); hub on/off LK22–LK24 |
| Concurrent lock and unlock | LK13–LK15 |
| Delayed, duplicated, out-of-order reports | LK20, LK21 |
| Hub offline and failed commands | LK16, LK17 (failure), LK18 (jammed lock), LK22–LK24 (offline, then back) |
| UI consistency after success and failure | LK3, LK6, LK9, LK12, LK17 |
| Unlock confirmation requirement | LK2, LK7, LK23 |
| No accidental unlock when locking | LK8, LK10, LK11, LK23 |

**Changes to existing suites**
- `r1-ui.cjs`: exact label matches (`/^Ytterdörren är olåst\./` cannot match the pending label); waits for the dialog after the fresh read; a set-up step locks the door through the hub before the run; every toast is recorded and reported if a dialog is missing.
- `r1-e2e-hub.mjs` 3.2: a failed lock now clears `requested` and records `last_error`.
- `r1-integration.mjs` H15: detail output only; the assertion is unchanged.

## 5. Test results (against real staging, after the fix)

| Suite | File | Result |
|---|---|---|
| DB boundary (roles, RLS, RPCs, guard, rate limit, lock-state ordering) | `supabase/tests/security.sql` | **130/130 on staging** (116 + 14 new), **130/130 locally** |
| Integration via the real API | `tests/staging/r1-integration.mjs` | **94/94** |
| End to end with the real hub and mock HA | `tests/staging/r1-e2e-hub.mjs` | **15/15** |
| UI, owner and guest, door and alarm (Vercel staging) | `tests/staging/r1-ui.cjs` | **16/16 in 5 consecutive runs**, plus 16/16 after the roll-forward |
| UI, two phones on one lock (Vercel staging) | `tests/staging/r1-lock-ui.cjs` | **25/25 in 5 consecutive runs**, plus 25/25 after the roll-forward |
| Rollback smoke test | `tests/staging/r1-rollback-smoke.mjs` | **9/9** against the rolled-back database, the pre-R1 edge function and the pre-R1 hub |
| After the roll-forward | integration, e2e, r1-ui, r1-lock-ui | **94/94, 15/15, 16/16, 25/25** |

**Repeated UI runs.** The two UI suites ran alternately in one loop, 5 times each, against the deployed staging app, the real hub and the mock Home Assistant. Every run passed: r1-ui 5 × 16/16 and r1-lock-ui 5 × 25/25, with no flaky checks.

**Discarded loops.** Three earlier loops are not counted, because the test harness was wrong, not the app:

1. The loop did not export the hub settings, so the hub that r1-lock-ui restarts exited at once ("Saknar hubbnyckel"). Every later lock check failed.
2. The loop overrode `AGIR_CLOUD` with the Supabase URL instead of the functions URL. The hub got 404 responses, and LK20/LK21 posted to the wrong URL. Those checks could pass without testing anything, so posting now has to succeed or the test fails.
3. The loop saved the pid of a wrapper shell instead of the hub. `stopHub` did not stop the hub, two hubs ran at once, and LK22 failed. `stopHub` now checks that the process really stopped, and the loop checks that exactly one hub runs and that the pid file names it.

The fixes are only in `tests/staging/r1-lock-ui.cjs`, `tests/staging/r1-ui.cjs` and the loop script. No app, hub or database code changed between the discarded loops and the valid one.

**DB tests on staging.** The 130 checks in `security.sql` ran via `execute_sql` in 5 parts, because staging has no direct database connection. All fixtures (households, test users, schema `t`) were removed afterwards.


## 6. Rollback procedure (verified on staging)

The order matters. The R1 client calls RPCs that the rollback removes, so the database, the edge function and the client roll back together.

1. Stop the hubs, or switch them to the pre-R1 hub bundle.
2. Apply `agir-home/supabase/rollback/*enforcement.down.sql`. This restores the 4 write policies, the grants and the production `join_household`, and drops the guard trigger.
3. Apply `agir-home/supabase/rollback/*foundation.down.sql`. This drops the R1 functions and triggers, including the two lock-state triggers. The R1 tables and the audit log are **kept** (inert).
4. Deploy `agir-home/supabase/rollback/agir-hub.v7.index.ts` as `agir-hub` with `verify_jwt = false`. This is byte-for-byte the production v7 source (same ezbr hash `13cade3e…`).
5. Redeploy the pre-R1 web client.
6. Verify with `r1-rollback-smoke.mjs`.

**Release gate run (2026-12-07):**

| Step | Result |
|---|---|
| R1 hub stopped | ok |
| Enforcement and foundation down files applied (staging migrations 9 and 10) | ok. No R1 functions remain. |
| Pre-R1 `agir-hub` deployed from `rollback/agir-hub.v7.index.ts` | ok. ezbr `13cade3e…`, **identical to production v7**. |
| Pre-R1 hub bundle started | ok, 2 devices from Home Assistant |
| `r1-rollback-smoke.mjs` | **9/9**: old direct writes work again; the old hub executes and reports; the production `join_household` is back; the HA map, the audit log and the device registry are kept |
| Roll-forward: both migration files, the R1 edge function, the R1 hub | ok |
| Re-verification | integration 94/94, e2e 15/15, r1-ui 16/16, r1-lock-ui 25/25 |


## 7. Remaining weaknesses and risks

| ID | Issue | Severity | Note |
|---|---|---|---|
| W1 | Intermittent wrong lock display on a non-runner phone | **Fixed** | Section 4. Covered by LK1–LK25 and `security.sql` section 12. |
| W2 | `device_state.requested` was not cleared when a command ended `expired` or `rejected` | **Fixed** | `agir_command_finished` (12.6, 12.7, e2e 3.2) |
| W3 | The phone still pushes stale `alarm` and `hubSeen` in the settings blob | Low under R1 | The guard blocks them (logged) |
| W4 | Production Vercel projects build SSO-protected previews of this branch, and those previews point at **production** Supabase | Medium during rollout | Section 9 |
| W5 | The rollback doesn't re-grant TRUNCATE to `anon` and `authenticated` | Intended | That grant was a pre-existing weakness |
| W6 | Pre-existing in production: `kamera_aktiv` is callable by `anon`; leaked-password protection is off | Low to medium | Outside R1 scope |
| W7 | Web push not tested: no VAPID keys on staging | Low | Push code is unchanged in R1 |
| W8 | The hub bundle's default cloud URL is production | Low | Set per install. Staging overrode it. |
| W9 | `supabase/functions/agir-hub/index.ts` header comment still says "NOT DEPLOYED" | Cosmetic | |
| W10 | `harSynkatMed` edge case on legacy installs that never synced | Low | Covered by U16 for fresh installs |
| W11 | The staging branch costs money every hour | Cost | Delete `r1-staging` once you decide |
| W12 | Installed hubs run the old bundle until updated. An old hub still reports a lock's commanded state right after the service call. | Low | The server ordering trigger and the client's pending state limit the effect. Update hubs (add-on) together with the release. |
| W13 | The lock ordering relies on `state.changedAt` from Home Assistant (`last_changed`). A report without `changedAt` (old hub, legacy path) is not ordered. | Low | The newest writer wins, as before R1 |
| W14 | A phone that is not the runner shows "Ingen kontakt" when the hub has been silent for 15 min, or a runner phone for 10 min | Intended | Explicit instead of a guessed state. Tapping can then only lock. |
| W15 | The public alias `agir-home-r1-staging.vercel.app` is reachable without SSO (as Vercel's production alias of the staging project) | Low | Staging data only; `noindex`. Consider adding protection or deleting the project after R1. |
| W16 | The UI tests depend on the harness: hub settings exported, `AGIR_CLOUD` left as the functions URL, and the hub's own pid in the pid file. Three early loops broke these rules and were discarded. | Test-only | The harness now checks each rule and fails loudly. Section 5 lists only valid runs and explains the discarded ones. |
| W17 | The integration test I8 shares the invite-code rate limit with earlier runs, so running the suite twice within 15 minutes trips the limit | Test-only | Clear `join_attempts` on staging between runs. The limit itself behaves as designed. |

## 8. Release gate status

- The lock-state bug is fixed at the source on all three layers: client, hub and database.
- The new tests reproduce each failure mode.
- All suites pass on real staging: DB 130/130, integration 94/94, e2e 15/15, r1-ui 5 × 16/16, r1-lock-ui 5 × 25/25.
- The rollback was verified again with the gate fix included (9/9), then rolled forward and re-verified.
- Production was checked read-only after all runs. It is unchanged: `agir-hub` v7 (ezbr `13cade3e…`), `agir-push` v2, `agir-turn` v1, 15 migrations, 39 policies, and no R1 functions, tables or triggers.
- **Gate result: ready for production, pending your explicit approval.** Nothing has been applied, deployed or promoted to production.

## 9. Vercel preview security verification

Checked read-only through the Vercel API on 2026-12-07. **No Vercel setting was changed.**

**Projects in team `nordic-agir` connected to this repository**

| Project | Root / build | Production deployment (what the public alias serves) | Deployments from this branch |
|---|---|---|---|
| `fastighet-agir-home` | `agir-home`, `npm run build` (default mode) | `dpl_5xN8AHYKYkXwZ4HS9Txevtnu4c5V`, commit `7aa14ba` (a pre-cloud build: the bundle contains no Supabase URL at all), source `git` | Every push builds a **preview** (`target: null`), e.g. `dpl_4kWd8cWu61JN3s83p1Ub6keJfghh` for `04ee473` |
| `fastighet-agir-homes` | same | `dpl_3BomgZuGoqHViV5S619RCiQwVjFB`, commit `7aa14ba`, pre-cloud build | previews only |
| `fastighet-agir-home-xpm4` | same | `dpl_DYMQy4UqstdKUazUkf9hAuWVovU9`, branch `claude/rental-property-platform-56mu88` | previews only |
| `agir-home-r1-staging` | `agir-home/deploy/staging`, `vite build --mode staging`, build fails if the production ref is in the bundle | `dpl_E6Y3B5aruiauXTPGtX46Ve8KSi39`, commit `04ee473` | its own production alias (staging only) |

**Findings**

1. **No preview from this branch has been promoted.** Every deployment of this branch in the three `fastighet-*` projects since `7aa14ba` has `target: null` (preview). Their production aliases (`fastighet-agir-home.vercel.app`, `fastighet-agir-homes.vercel.app`, `fastighet-agir-home-xpm4.vercel.app`) still serve the old pre-cloud bundles; checked by fetching the live bundles.
2. **A preview becomes production only through an explicit action.** Either someone promotes it manually (dashboard "Promote to Production", `vercel promote`, or the promote/alias API), or a commit lands on the project's production branch. Pushes to this branch create previews only.
3. **This branch was once the production source.** The current production deployments of `fastighet-agir-home` and `fastighet-agir-homes` were created by git (`source: git`) from this branch at `7aa14ba`. Both projects were updated about 10 seconds later, and every later push from this branch has been a preview. The production branch was therefore most likely changed away from this branch then. The Vercel API tool used here does not return the `productionBranch` field, so **this must be confirmed in the dashboard** (Project → Settings → Git → Production Branch) before release.
4. **The previews of this branch use production Supabase.** None of the projects define Vercel environment variables. The client's fallback is `https://owbfmtzlcbezfhpheyje.supabase.co` (`src/cloud/index.ts`), so a default build talks to production. These R1 previews call R1 RPCs that production does not have yet. **Promoting one before migrations 1 and 2 are live would break the app.** They are behind Vercel SSO: every deployment URL and branch alias returned `302` to `vercel.com/sso-api`.
5. **Staging deployments use staging credentials only.**
   - The staging project builds with `--mode staging` (`.env.staging` sets the staging URL and its publishable key).
   - Its build command fails if `owbfmtzlcbezfhpheyje` appears in the output.
   - The deployed bundle contains the staging ref once and the production ref zero times (checked on the live `agir-home-r1-staging.vercel.app`).
   - UI check U13 records every request host in the browser and passes only when no request goes to production.
   - No Supabase service key is in any Vercel project. Only the publishable (anon) key is in the client, as designed.

**Promotion restrictions (to keep until production approval)**

- Never use "Promote to Production" or "Redeploy to Production" on any deployment of `claude/exciting-hamilton-onhtmp` in `fastighet-agir-home`, `fastighet-agir-homes` or `fastighet-agir-home-xpm4`.
- Do not change the production branch of those projects to this branch, and do not merge this branch into whichever branch they use, until step 5 of the checklist below.
- Do not assign the production aliases to a preview (alias API).
- Never promote anything from `agir-home-r1-staging` into another project. It is built against staging and its build refuses the production ref.

Recommended hardening, **not applied** (each needs your approval because it changes production configuration):
- (a) Confirm or set the production branch of the three `fastighet-*` projects in the dashboard.
- (b) Turn off automatic builds of this branch in those projects (`git.deploymentEnabled` for `claude/exciting-hamilton-onhtmp`, or Ignored Build Step).
- (c) Set `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` explicitly per environment, so that preview builds don't fall back to production.
- (d) Remove or protect the public staging alias after R1.

## 10. Final production deployment checklist

Do nothing on this list before explicit approval. Verify the production ref `owbfmtzlcbezfhpheyje` before every step.

1. **Freeze and back up.**
   - Announce a short window.
   - Take a database backup (Supabase dashboard → Database → Backups, or `pg_dump` of `public` and `auth`).
   - Record the current `agir-hub` version (v7, ezbr `13cade3e…`) and the current production deployment ids from section 9.
2. **Vercel guard.**
   - Confirm the production branch of the web project (section 9, item 3).
   - Make sure no preview of this branch is pending promotion.
3. **Migration 1** (`20261208100000_r1_security_foundation.sql`, including the lock-state triggers). Then check:
   - the R1 functions exist
   - `agir_device_state_order` and `agir_command_finished` are present
   - 39 + new policies, as on staging
4. **Edge function** `agir-hub`: deploy the R1 `supabase/functions/agir-hub/index.ts` with `verify_jwt = false`. Check the ezbr matches the staging R1 deployment.
5. **Web client.**
   - Build and deploy the R1 client to the production web project from a commit that contains `04ee473`.
   - Confirm the production bundle contains the production ref only.
   - Smoke test on a real phone: sign in, see the door state, lock (no dialog), unlock (dialog), the alarm.
6. **Hubs and add-on.**
   - Publish the add-on with the rebuilt `agir-hub.mjs`.
   - Update installed hubs (W12).
7. **Migration 2** (`20261208100100_r1_security_enforcement.sql`). Then check that direct writes are refused, with read-only checks plus one test household.
8. **Post-release verification.**
   - Run the R1 checks read-only (policies, grants, functions).
   - Run a manual two-phone test on the real lock: one phone not the runner; lock and unlock from both; hub restart.
   - Watch `security_events` and `device_commands` (`failed`/`expired`) for 24 h.
9. **Rollback trigger:** any failure in steps 3–8 that blocks normal use → follow section 6 in order.
10. **After release:** apply the Vercel hardening (section 9), delete the `r1-staging` branch, and remove the staging Vercel project or its public alias.

**No production action has been taken. Waiting for explicit approval.**
