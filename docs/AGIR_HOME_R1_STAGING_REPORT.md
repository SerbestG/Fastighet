# Agir Home – Release 1: staging validation report

Date: 2026-12-07 · Branch: `claude/exciting-hamilton-onhtmp` · R1 code commit: `678b9e3` (with staging fixes in `8aedfd2`)

**Status: staging validation finished. Production has not been touched. Waiting for explicit approval before any production step.**

## 1. Staging environment

| | |
|---|---|
| Supabase staging branch | `r1-staging`, project ref **`tsamgmiwvdcvwpdetexo`** (parent `owbfmtzlcbezfhpheyje`) |
| How isolation was confirmed | Branch ref checked before every operation. Every SQL write is guarded by `inet_server_addr()` (staging host `2a05:d016:c4a:9700:…`, production is `2a05:d016:2b6:b300:…`). All test scripts refuse a URL that contains the production ref. |
| Web app (staging) | Separate Vercel project, `https://agir-home-r1-staging.vercel.app`, built with `--mode staging`. It points only at the staging ref (UI test U13 checks every request host). |
| Hub | Real R1 hub bundle (`agir-home/hub`) against a mock Home Assistant, using the staging cloud URL and a staging hub token |

## 2. Migrations applied (staging only), in order

| # | Migration name on staging | Purpose |
|---|---|---|
| 1 | `r1_security_foundation` | Migration 1: RPCs, `devices`, `security_events`, confirmations, `join_attempts`, triggers. Applied first and tested with the real app before migration 2. |
| 2 | `r1_security_enforcement` | Migration 2: removes direct write policies and grants, adds the guard trigger, rate-limits `join_household`, revokes TRUNCATE |
| 3 | `r1_rollback_enforcement` | Rollback test: `supabase/rollback/*enforcement.down.sql` |
| 4 | `r1_rollback_foundation` | Rollback test: `supabase/rollback/*foundation.down.sql` |
| 5 | `r1_security_foundation_reapply` | Roll-forward: migration 1 again (idempotent) |
| 6 | `r1_security_enforcement_reapply` | Roll-forward: migration 2 again |

**End state on staging:** R1 fully applied.

## 3. Deployment status

| Component | Staging | Production |
|---|---|---|
| `agir-hub` edge function | v8 R1 → v9 pre-R1 (rollback test) → **v10 R1** (ezbr `1722268e…`, identical to v8) | **untouched**: v7, ezbr `13cade3e…` |
| `agir-push`, `agir-turn` | unchanged | untouched (v2 and v1) |
| Web app | Deployed to the separate staging Vercel project | **untouched** |
| Database | R1 migrations 1 and 2 | **untouched**: 15 migrations, none from R1. 39 policies, no R1 functions or tables. Re-verified read-only at the end of the run. |

## 4. Test results (against real staging)

| Suite | File | Result |
|---|---|---|
| DB boundary (roles, RLS, RPCs, guard, rate limit) | `agir-home/supabase/tests/security.sql` | **116/116** |
| Integration via the real API: roles, device control, alarm, confirmations, settings, join, hub RPCs, failure handling | `agir-home/tests/staging/r1-integration.mjs` | **94/94**, both after the first apply and after roll-forward |
| End to end with the real hub and mock HA: commands, automation, hub state, expiry, offline hub | `agir-home/tests/staging/r1-e2e-hub.mjs` | **15/15**, both after the first apply and after roll-forward |
| UI: real web app on the Vercel staging deployment, owner and guest, door and alarm | `agir-home/tests/staging/r1-ui.cjs` | **16/16** in most runs. U2 failed once and U7/U8 once (see W1). |
| Rollback smoke test: pre-R1 app paths and pre-R1 hub | `agir-home/tests/staging/r1-rollback-smoke.mjs` | **9/9** |
| Migration 1 only, R1 client (before migration 2) | manual and integration run | The app works. Old direct paths still open, as designed. |

The server side was correct in every run. Nothing unauthorized reached Home Assistant: a guest can't unlock or disarm, an unlock needs a confirmation, and a confirmation can't be reused or replayed.

## 5. Remaining weaknesses and risks

| ID | Issue | Severity | Note |
|---|---|---|---|
| W1 | **Intermittent wrong lock display on a phone that isn't the HA runner.** Twice in about six UI runs the app showed the door in the opposite state to the cloud's hub-confirmed state. As a result, one tap asked for an unlock confirmation when the user wanted to lock. The phone also tried to report `k1` state, which the server correctly rejected (`not_trusted`). Not reproducible on demand: two dedicated probes were correct. | Medium (UX and trust; not a security breach) | Likely cause: optimistic local apply, plus `hamta`/`applyRemoteDevice` and mock-adapter/auto-lock interplay for HA-mapped devices on a remote phone. Recommend fixing before or right after production: no optimistic apply and no sink reports for haMap devices when the phone isn't the runner. |
| W2 | `device_state.requested` isn't cleared when a command ends `expired` or `rejected` | Low | No UI impact today |
| W3 | The phone still pushes stale `alarm` and `hubSeen` in the settings blob | Low under R1 | The guard blocks them (logged). Before R1 they overwrote server values. |
| W4 | The production Vercel project auto-builds SSO-protected preview deployments of this branch, and they point at **production** Supabase | Medium during rollout | A preview of the R1 client against the pre-R1 production DB is broken, but harmless behind SSO. Don't promote one. |
| W5 | The rollback doesn't re-grant TRUNCATE to `anon` and `authenticated` | Intended | That grant was a pre-existing weakness |
| W6 | Pre-existing in production: `kamera_aktiv` is callable by `anon`, and leaked-password protection is off | Low to medium | Outside R1 scope |
| W7 | Web push not tested: there are no VAPID keys on staging | Low | Push code is unchanged in R1 |
| W8 | The hub bundle's default cloud URL is production | Low | It is set per install. Staging overrode it. |
| W9 | `agir-home/supabase/functions/agir-hub/index.ts` header comment still says "NOT DEPLOYED" | Cosmetic | |
| W10 | `harSynkatMed` edge case on legacy installs that never synced | Low | Covered by U16 for fresh installs |
| W11 | The staging branch costs money every hour | Cost | Delete the `r1-staging` branch once you decide |

## 6. Rollback procedure (verified on staging)

The order matters. The R1 client calls RPCs that the rollback removes, so the database, the edge function and the client roll back together.

1. Stop the hubs, or switch them to the pre-R1 hub bundle.
2. Apply `agir-home/supabase/rollback/*enforcement.down.sql`. This restores the 4 write policies, the grants and the production `join_household`, and drops the guard trigger.
3. Apply `agir-home/supabase/rollback/*foundation.down.sql`. This drops the R1 functions and triggers. The R1 tables and the audit log are **kept** (inert).
4. Deploy `agir-home/supabase/rollback/agir-hub.v7.index.ts` as `agir-hub` with `verify_jwt = false`. This is byte-for-byte the production v7 source. On staging the redeploy produced the same ezbr hash, `13cade3e…`.
5. Redeploy the pre-R1 web client.
6. Verify with `r1-rollback-smoke.mjs` (9/9 on staging). Also compare the policy, function and grant catalog with production: on staging they matched, apart from the retained R1 tables.

Roll-forward after a rollback was also verified: both migrations re-applied cleanly, integration passed 94/94 and end-to-end passed 15/15.

## 7. Readiness verdict

**R1 is ready for production approval, conditionally.** The server-side security model (the purpose of R1) passed every test on real staging infrastructure. Rollback and roll-forward are proven.

Before or as part of approval, please decide on:
- **W1** (intermittent lock display): fix the client first (recommended, small change), or ship and fix in a follow-up. The server prevents any harm either way.
- **W4**: make sure no production-Vercel preview of this branch gets promoted. Deploy the web client only after both migrations and the edge function are live.

Suggested production order, once approved:
1. Back up.
2. Migration 1.
3. Edge function v10 bundle.
4. Web client.
5. Smoke test.
6. Migration 2.
7. Run the R1 checks read-only plus a manual phone test.

**No production action has been taken. Waiting for explicit approval.**
