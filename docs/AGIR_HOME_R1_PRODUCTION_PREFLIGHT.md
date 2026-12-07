# Agir Home – Release 1: production preflight

Date: 2026-12-07 · Branch `claude/exciting-hamilton-onhtmp` · Release commit: **`907816b`** (`907816b682248181f7c515e5d4daffb2241ab970`)

**Status: PREFLIGHT COMPLETE. NOTHING has been applied, deployed, promoted or changed in production. No Vercel production setting has been changed.** Every production step below waits for your explicit approval.

Background: the staging validation is in `AGIR_HOME_R1_STAGING_REPORT.md`.

---

## 1. Vercel: preview isolation

### 1.1 Root cause

Every client build used to contain a fallback in `agir-home/src/cloud/index.ts`: when `VITE_SUPABASE_URL` / `VITE_SUPABASE_KEY` were missing, it used the **production** Supabase URL and publishable key. None of the Vercel projects defines any environment variable. As a result, every preview build from 2026-12-01 (commit `8cf78a3`) up to `907816b` talks to production Supabase.

### 1.2 Fix (commit `907816b`, on this branch only)

| Layer | Change |
|---|---|
| Web app source | The fallback is removed. With no valid URL or key, the app throws at startup and talks to nothing. |
| Build (`agir-home/vite.config.ts` + `agir-home/cloud-guard.mjs`) | The build stops when the URL or key is missing. Only `sb_publishable_…` keys are accepted, so a secret or service-role key can never be bundled. The **production** project ref is accepted only when all of these hold: `AGIR_ALLOW_PRODUCTION=1`, a Vercel build with `VERCEL_ENV=production`, and not `--mode staging`. |
| Hub (`agir-home/hub/main.ts`) | There is no default cloud URL: without a valid `AGIR_CLOUD` the hub exits. The production URL is set only in the Home Assistant add-on image (`agir-hub-addon/agir_hub/Dockerfile`). |
| Tests | `agir-home/tests/cloud-target.test.ts` adds 9 checks. All unit tests pass (28/28), and `tsc` is clean. |

### 1.3 Verification

**Local build matrix.** These are real `vite build` runs:

| Scenario | Result |
|---|---|
| Vercel preview, no variables (today's situation in every production project) | **refused** |
| Vercel production, no variables | **refused** |
| Vercel preview with production variables leaked into Preview scope | **refused** ("refused for Vercel preview builds") |
| Vercel production with production URL but without `AGIR_ALLOW_PRODUCTION=1` | **refused** |
| Vercel production with production URL + `AGIR_ALLOW_PRODUCTION=1` | built; bundle contains production ref only |
| Local build without variables | **refused** |
| Staging project (`--mode staging`) | built; bundle contains **staging ref only** |
| `--mode staging` with production variables injected | **refused** |
| Preview with staging variables | built; staging ref only |

**On Vercel itself, for commit `907816b`:**

| Project | Deployment | Result |
|---|---|---|
| `fastighet-agir-home` | `dpl_ABmG1PteXiPqHiVFKh2P2ehZbrKF` (preview) | **ERROR**: "Agir Home build refused: VITE_SUPABASE_URL and VITE_SUPABASE_KEY must be set (there is no default project)." |
| `fastighet-agir-homes` | `dpl_7fwgJbHRAjt2GwRgHf416T56PAiF` (preview) | **ERROR**, same reason |
| `fastighet-agir-home-xpm4` | `dpl_FH7oqh9wgaHZ7GpCvsNTGEhTNjiL` (preview) | **ERROR**, same reason |
| `agir-home-r1-staging` | `dpl_JByneQ4Qp2cy5jBPWkFVkviHLmdb` (staging project) | **READY** |

The live staging bundle contains the staging ref once and the production ref zero times. The live UI test against `https://agir-home-r1-staging.vercel.app` passed 16/16.

After the hub change, staging was re-verified: e2e 15/15, r1-lock-ui 25/25 and r1-ui 16/16, against the new hub bundle. Started without `AGIR_CLOUD`, the hub exits with an error.

**Environment variables, checked 2026-12-07.** All four projects (`fastighet-agir-home`, `fastighet-agir-homes`, `fastighet-agir-home-xpm4`, `agir-home-r1-staging`) have **no environment variables**, and `hiddenProductionEnvCount` is 0. There is no database credential anywhere in Vercel. The service-role key exists only as a Supabase edge-function secret.

### 1.4 Production branch

**The Vercel API does not expose the configured production branch, and I have no dashboard access.** The evidence:

| Project | Production deployments ever | Inference |
|---|---|---|
| `fastighet-agir-home` | 1: `dpl_5xN8AHYKYkXwZ4HS9Txevtnu4c5V`, commit `7aa14ba` of **this branch**, 2026-11-27 09:27:03 UTC (6 s after the commit). Project settings were updated at 09:27:14. | At 09:27 the production branch was this branch. Since then, 50 builds of this branch have all been previews, so **it is no longer this branch**. Most likely it is the repository default branch `claude/rental-property-platform-56mu88`, but that is **not verified**. |
| `fastighet-agir-homes` | 1: `dpl_3BomgZuGoqHViV5S619RCiQwVjFB`, same commit and timing | Same as above. |
| `fastighet-agir-home-xpm4` | 1: `dpl_DYMQy4UqstdKUazUkf9hAuWVovU9`, commit `1dc54d9` of `claude/rental-property-platform-56mu88`, 2026-11-25 | Production branch is most likely the default branch. |

**Action for you, read-only:** for each of the three projects, open Vercel → project → Settings → Git → *Production Branch*, and send me what it says. This is the one preflight item I cannot confirm myself.

### 1.5 Deployment inventory

The inventory is complete; the pagination was read to the end.

| Project | Production | Previews from this branch | Previews that embed the production URL (built 2026-12-01 to 2026-12-07, before `907816b`) |
|---|---|---|---|
| `fastighet-agir-home` | 1 (`7aa14ba`) | 50 READY + 1 ERROR (`907816b`) | 36 |
| `fastighet-agir-homes` | 1 (`7aa14ba`) | 50 READY + 1 ERROR | 36 |
| `fastighet-agir-home-xpm4` | 1 (`1dc54d9`, default branch) | 51 READY + 1 ERROR | 36 |
| `agir-home-r1-staging` | 3, all staging (`04ee473`, `907816b`, …) | n/a | 0 (staging ref only) |

**The two production deployments in the report** (`dpl_5xN8…`, `dpl_3Bomg…`) were re-checked live:
- `https://fastighet-agir-home.vercel.app` and `https://fastighet-agir-homes.vercel.app` return 200 with a pre-cloud bundle that has **no Supabase URL at all**.
- `https://fastighet-agir-home-xpm4.vercel.app` is the same.
- Preview and branch URLs return 302 to Vercel SSO.

**Remaining exposure.** About 108 older READY previews (36 per project) embed the production URL and publishable key. They are reachable only by team members through Vercel SSO. Promoting one of them would put an old, un-guarded client on production. See proposed change V4.

### 1.6 Proposed Vercel production changes (NOT made)

| # | Change | Impact | Why |
|---|---|---|---|
| V1 | Choose **one** production project for the app (proposal: `fastighet-agir-home`). | Decides which public URL is the app. | Three projects deploy the same app from the same repository. |
| V2 | In that project, add **Production-scope-only** variables: `VITE_SUPABASE_URL=https://owbfmtzlcbezfhpheyje.supabase.co`, `VITE_SUPABASE_KEY=<the existing publishable key>`, `AGIR_ALLOW_PRODUCTION=1`. **No Preview or Development scope. Never a secret or service-role key.** | Only production builds of that project can target production. Previews keep failing closed. The current production deployment is unaffected until a new deployment. | This is the only way a build can reach production after `907816b`. |
| V3 | For the other two projects: turn off automatic Git deployments (Settings → Git → *Ignored Build Step* `exit 0`), or delete the projects. | They stop building. Deleting also removes their `.vercel.app` URLs, which today serve the old pre-cloud app. | Fewer places that could ever be pointed at production. |
| V4 | Delete the ~108 pre-guard READY previews, or at minimum agree that **no preview is ever promoted**. Production is deployed only by an explicit `target=production` deployment of a named commit. | Old preview URLs stop working (SSO-only today). | They embed the production URL and the old client. |
| V5 | Confirm the production branch (section 1.4) and keep it **off** this branch. | None if unchanged. | With V2 in place, a push to the production branch builds production with the R1 client. |

With V2 in place and the guard in the code, a production build happens only in the chosen project, from a production-scope build, with an explicit flag. Every other build fails before it produces a bundle.

---

## 2. Installed hubs

### 2.1 What is deployed today

Production was read-only queried on 2026-12-07; counts only, no personal data.

| Fact | Value |
|---|---|
| Households | 24, all with a hub token |
| Households with a hub as runner now | **0** |
| Hub heartbeat in the last 7 days | **0** households |
| Hub state reports ever | 1 household; last at 2026-12-04 14:09 UTC |
| Hub events ever | 4 households; last at 2026-12-04 14:09 UTC |
| `agir-hub` edge function calls, last 24 h | **0** |
| Households with members | 1 (2 members) |

**No hub is running against production now.** Any hub that ran before was a pre-R1 build: up to 2026-12-04 the bundle was `3fb7cd3`/`7030136`, and the last pre-R1 bundle is `b1d0d83`. Pre-R1 hubs do not report a version. From `907816b`, the hub writes "version 1.1.0" in its start event, so versions can be monitored from now on.

### 2.2 How hubs are distributed and updated

| Channel | How it updates | Note |
|---|---|---|
| Home Assistant add-on (`agir-hub-addon`, `repository.yaml`) | Home Assistant offers an update **only when `config.yaml` `version` changes**. Today it is `1.0.0` for both the pre-R1 and the R1 bundle. | The add-on exists only on `claude/exciting-hamilton-onhtmp`, not on the default branch. Installs must have added the repository with that branch. **Releasing the R1 hub = bumping the add-on version to `1.1.0` on the branch the add-on is installed from.** That step is not done; it publishes an update to every add-on install. |
| Manual Node install (`/agir-hub.mjs` downloaded from the web app) | Replace the file and restart. From 1.1.0, `AGIR_CLOUD` must be set (documented in the file header). | |

### 2.3 Compatibility

Every combination below was exercised on staging, except where marked.

| Hub | Backend | Web app | Result |
|---|---|---|---|
| pre-R1 | pre-R1 (today) | pre-R1 | today's production |
| pre-R1 | R1 migration 1 + R1 edge function | either | **Works.**<br>The hub receives only server-authorized, non-expired commands and executes them. It never acks, so those commands stay `claimed`; the app's pending state times out after 90 s and the confirmed state arrives through the state report.<br>Old behaviour kept: an arriving member disarms the alarm even when it is a guest. This is the pre-existing production behaviour, not a regression.<br>Verified by the rollback smoke test: pre-R1 hub ↔ v7. Also verified by integration and e2e: R1 RPCs called the way the old hub calls them. |
| pre-R1 | R1 migrations 1 + 2 | R1 | Works as above. The hub uses only the edge function (service role), so enforcement does not affect it. |
| R1 1.1.0 | pre-R1 (if a hub updates early) | pre-R1 | **Works, degraded and safe.**<br>`ack` returns 400 "Okänd åtgärd": logged, harmless.<br>`presence` has no `kanLarma`, so the hub **does not** disarm on arrival (fail safe).<br>Commands and states work as in v7. |
| R1 1.1.0 | R1 | R1 | Fully validated on staging. |
| any | R1 migration 2 | **pre-R1 web app** (old installed PWA not yet reloaded) | **Incompatible for writes**: direct writes are refused, so controls fail until the app reloads. Reads still work. This is why migration 2 comes after the web deploy and a waiting period. |

No combination is unsafe. The only broken combination is an old web client against migration 2, and the order below prevents it.

### 2.4 Rollout order (hubs in context)

1. Production migration 1 (additive).
2. Production `agir-hub` edge function R1. From here, pre-R1 hubs keep working, and R1 hubs work fully.
3. Web app R1 (V1/V2 first).
4. Hub release: bump the add-on `version` to `1.1.0` and push to the add-on's branch. This can be done any time after step 2.
5. Wait at least 24 h for installed PWAs to reload (service worker update), then apply migration 2.

### 2.5 Monitoring (read-only SQL, production)

```sql
-- Hubs that started with the R1 bundle since the release (replace the timestamp)
select household_id, max(at) from public.household_log
 where source = 'hub' and title like '% startade' and sub like '%version 1.1.0%' and at > '<release time>' group by 1;
-- Households whose hub is active (heartbeat < 15 min)
select household_id from public.household_state
 where data->>'runner' = 'hub' and (data->>'hubSeen')::bigint > extract(epoch from now()) * 1000 - 900000;
-- Active hubs that are NOT 1.1.0 = still pre-R1: the difference between the two queries above.
-- Old-hub signature: hub commands that never get an ack
select household_id, count(*) from public.device_commands
 where status = 'claimed' and claimed_by like 'hub:%' and claimed_at < now() - interval '5 minutes' group by 1;
-- Failed or expired commands
select household_id, status, error_code, count(*) from public.device_commands
 where status in ('failed', 'expired', 'rejected') and created_at > now() - interval '1 day' group by 1, 2, 3;
```

### 2.6 A hub that fails to update or start

- **Automatic fallback.** When a hub stops sending heartbeats, its runner role lapses: the server stops treating it as active after 10 min (`agir_hub_active`), and phones treat it as gone after 15 min (`hubLever`). An owner or adult phone that reaches Home Assistant then becomes the runner, and the app shows "Ingen kontakt" instead of guessing a lock state.
- **Manual install without `AGIR_CLOUD`.** The hub exits with "Saknar eller fel AGIR_CLOUD". Fix: set `AGIR_CLOUD=https://owbfmtzlcbezfhpheyje.supabase.co/functions/v1`. The add-on sets this itself.
- **Roll a hub back.** The pre-R1 bundle is `git show b1d0d83:agir-home/public/agir-hub.mjs` (sha256 `f27c1e6e…`). It works against the R1 backend (section 2.3). For the add-on, revert the version bump commit and bump again (for example to `1.1.1`) with the old bundle; Home Assistant does not downgrade by itself.
- **Stuck `claimed` commands from old hubs.** These are harmless. They expire from the UI after 90 s and need no cleanup.

---

## 3. Final preflight

| Item | Value |
|---|---|
| Vercel production branch | **Not readable via API.** Evidence: not this branch since 2026-11-27 09:27 UTC; likely `claude/rental-property-platform-56mu88`. **Needs your dashboard confirmation** (section 1.4). |
| Preview isolation | **Enforced in code and verified on Vercel**: previews of `907816b` fail to build in all three production-linked projects. ~108 older previews still embed the production URL (SSO-only, see V4). |
| Deployment inventory | Section 1.5 |
| Production Supabase project | **`owbfmtzlcbezfhpheyje`**. DB host `2a05:d016:2b6:b300:…`. 15 migrations, 39 policies, no R1 objects. `agir-hub` v7 (ezbr `13cade3e…`), `agir-push` v2, `agir-turn` v1. Re-checked read-only after all work today. |
| Staging (not production) | `tsamgmiwvdcvwpdetexo`, R1 fully applied, `agir-hub` v12 |

**Migration files** (applied in this order, each in one step):

| # | File | Bytes | sha256 |
|---|---|---|---|
| 1 | `agir-home/supabase/migrations/20261208100000_r1_security_foundation.sql` | 55001 | `c5f60ad2a3b0581f9dfd7ac7ff06fda6a89eec047f7e999a355706cf7b57373e` |
| 2 | `agir-home/supabase/migrations/20261208100100_r1_security_enforcement.sql` | 8748 | `afeff54ee2e0b0cbe09482ae4c8eb734c4af3ed0daceb0aa0af729e341ab87c9` |

**Rollback files:**

| File | sha256 |
|---|---|
| `supabase/rollback/20261208100100_r1_security_enforcement.down.sql` | `ddbe614dac60d54dbf6794ef489e7c0742289205dc9c538214d1ef7e74ee183e` |
| `supabase/rollback/20261208100000_r1_security_foundation.down.sql` | `041eea4ee31a00c5b4dce17078d8c2498ec60789296862712580dafbb31d942b` |
| `supabase/rollback/agir-hub.v7.index.ts` (re-deploys with ezbr `13cade3e…`, identical to production v7) | `28cc6f0666955300484b916a4a1c56edd1d95fec6bdaf053db8e440d922cb9ae` |

**Edge function.**
- `agir-home/supabase/functions/agir-hub/index.ts`, sha256 `b0da1a2e18bd929dc224d89fa2dd3118efab876240a7d7483a3509f75034885a`.
- Deploy as `agir-hub` with `verify_jwt = false`.
- On staging this exact source is v12 with ezbr `1722268e3be36d75c12cff0b87e43331d81f95621b84152e47e6c431d6079b55`. Production would become v8 with the same ezbr expected.
- `agir-push` and `agir-turn` are unchanged.

**Web app.**
- Commit `907816b`.
- Target: the chosen production project (V1), deployed explicitly with `target=production` from that commit after V2 is set.
- Not by promoting a preview, and not by merging into the production branch.

**Hub.**
- Bundle `agir-home/public/agir-hub.mjs` = `agir-hub-addon/agir_hub/agir-hub.mjs`, version 1.1.0, sha256 `5f68b00aa040dd373996241cd37800e81d1458c3bcdd8c8aab504b524cb6f9c0`.
- Add-on `Dockerfile` sha256 `5b46f02ae41eb5b95cc50b12ede72eb19c3ecaafdce83290efa6f5c35a8439fe`.
- The add-on `version` is still 1.0.0; bumping it is the hub release step.
- Plan: section 2.

### 3.1 Backup and rollback readiness

| Item | State |
|---|---|
| Data safety of the migrations | Migration 1 is additive: new tables, columns with defaults, functions, triggers. Migration 2 removes 4 write policies and client write grants, adds a guard trigger and replaces `join_household`. **No row is deleted or rewritten by either migration.** |
| Rollback procedure | Verified twice on staging, including with the release-gate fix (9/9). Order: hubs → enforcement down → foundation down → edge function v7 → previous web deployment. Section 6 of the staging report. |
| Web rollback | Re-promote the current production deployment (`dpl_5xN8…` for `fastighet-agir-home`). It is a rollback candidate today. |
| Database backup | **Not verifiable from this session**: there is no backup API in the tools here. Before step 1, confirm in Supabase → Database → Backups that a backup from today exists, or enable PITR, and note its time. A schema-plus-data dump with `supabase db dump` from your machine is a good extra safeguard. |
| Staging cost | The `r1-staging` branch keeps running and costs money each hour. Keep it until R1 is stable in production, then delete it. |

### 3.2 Production steps awaiting approval

Each step needs your go-ahead. I verify the production ref before every operation and stop on any mismatch.

| # | Step | Kind |
|---|---|---|
| 0 | You: confirm the production branch (1.4) and a fresh database backup (3.1). | read-only, you |
| 1 | Vercel V1–V5 (V2 is required, the rest recommended). | production setting |
| 2 | Apply migration 1, then run the read-only checks. | production DB |
| 3 | Deploy the `agir-hub` edge function R1 and check that the ezbr matches. | production function |
| 4 | Deploy web app `907816b` to the chosen project with `target=production` and verify the bundle (production ref, R1 client). | production web |
| 5 | Smoke-check with your own account: lock and unlock with confirmation, alarm, Agir Wall. | production use |
| 6 | Bump the add-on to `1.1.0` (hub release). | production hubs |
| 7 | After at least 24 h: apply migration 2, then re-check. | production DB |
| 8 | Monitor for 48 h with section 2.5; roll back per 3.1 on any security or availability regression. | read-only |

---

## 4. Execution runbook (prepared, NOT executed)

### 4.1 Open checks (blocking)

| Check | Result | Needed from you |
|---|---|---|
| Production branch of `fastighet-agir-home`, `fastighet-agir-homes`, `fastighet-agir-home-xpm4` | **Not verifiable here.** Neither the Vercel API (`get_project`, project domains) nor any other available tool exposes it, and there is no dashboard access. | The exact branch name per project (Settings → Git → Production Branch) |
| Current production Supabase backup | **Not verifiable here.** The Supabase API available here shows the project as `ACTIVE_HEALTHY` (Postgres 17, eu-north-1, project created 2026-12-01) but has no backup endpoint. | Confirmation that a backup from today exists (Database → Backups), with its time, or that PITR is on |

### 4.2 Exact Vercel changes

| # | Project | Exact change | Reversal |
|---|---|---|---|
| V1 | `fastighet-agir-home` (`prj_W9dekWl6CqJDm6sha36ySIJ2dxwv`) | Designated the **only** production app project. Production URL `https://fastighet-agir-home.vercel.app`. No setting change. | n/a |
| V2 | `fastighet-agir-home` | Create 3 environment variables, **target `production` only** (no `preview`, no `development`):<br>`VITE_SUPABASE_URL` = `https://owbfmtzlcbezfhpheyje.supabase.co` (plain)<br>`VITE_SUPABASE_KEY` = the existing publishable key `sb_publishable_s0SV…` (plain; public by design)<br>`AGIR_ALLOW_PRODUCTION` = `1` (plain)<br>No other variables. Never a secret or service-role key. | Delete the 3 variables |
| V3 | `fastighet-agir-homes` (`prj_4U00jabEc11T9QM1yDqWPOJYtagz`) and `fastighet-agir-home-xpm4` (`prj_Nb9ckccWoEyCEjTkDSdXMbrrwLSs`) | Set *Ignored Build Step* (`commandForIgnoringBuildStep`) to `exit 0`, so no further builds run. Deletion is optional and needs your separate decision; it removes their `.vercel.app` URLs. | Clear the setting |
| V4 | All three projects | Delete the READY previews created before `907816b` (36 per project embed the production URL; the full list comes from `list_deployments`). The current production deployments `dpl_5xN8…`, `dpl_3Bomg…` and `dpl_DYMQ…` are **kept** as rollback targets. Rule from now on: production is deployed only by an explicit `target=production` deployment of a named commit; previews are never promoted. | Not reversible (deleted previews are gone) |
| V5 | `fastighet-agir-home` | If its production branch is this branch, change it to the repository default branch. Otherwise no change. | Set it back |

### 4.3 Production sequence

Before every step: check the production ref `owbfmtzlcbezfhpheyje` and the DB host `2a05:d016:2b6:b300:…`. Stop on any mismatch or failed check.

| # | Action | Check after | Stop / rollback trigger |
|---|---|---|---|
| 0 | You confirm 4.1 | | |
| 1 | Apply V1–V5 | Variables list shows exactly 3, Production only; a fresh preview still fails closed | Any variable in Preview scope |
| 2 | `apply_migration` `20261208100000_r1_security_foundation.sql` (sha256 `c5f60ad2…`) | 16 migrations; R1 functions, tables and triggers present; policies still 39; old app still works | Error → `…foundation.down.sql` |
| 3 | Deploy `agir-hub` from `supabase/functions/agir-hub/index.ts` (sha256 `b0da1a2e…`), `verify_jwt=false` | v8, ezbr `1722268e…`; GET with a wrong token returns 401 | ezbr mismatch or 5xx → redeploy `rollback/agir-hub.v7.index.ts` (ezbr `13cade3e…`) |
| 4 | `create_deployment` on `fastighet-agir-home`, git ref `claude/exciting-hamilton-onhtmp`, sha `907816b`, `target=production` | READY; the build log shows "Supabase owbfmtzlcbezfhpheyje (PRODUCTION)"; the live bundle holds the production ref and no staging ref | Failure → re-promote `dpl_5xN8AHYKYkXwZ4HS9Txevtnu4c5V` |
| 5 | Smoke test with the owner account: sign-in, lock, unlock with confirmation, alarm on/off with confirmation, guest restrictions | `security_events` rows, no `command_denied` for the owner | Any wrong lock display or unconfirmed unlock → steps 4 and 3 rollback |
| 6 | Hub release: set `agir-hub-addon/agir_hub/config.yaml` `version: "1.1.0"`; commit and push to the add-on branch | Monitoring queries (2.5) | Hub misbehaves → bump to `1.1.1` with the pre-R1 bundle `b1d0d83` |
| 7 | At least 24 h after step 4: `apply_migration` `20261208100100_r1_security_enforcement.sql` (sha256 `afeff54e…`) | 4 write policies gone (35 policies); guard trigger present; owner smoke test again | Error or blocked legitimate use → `…enforcement.down.sql` |
| 8 | Monitor for 48 h (section 2.5), then decide whether to delete the staging branch | | |

Full rollback (any stage) follows the staging-report section 6 order: hubs → enforcement down → foundation down → `agir-hub` v7 → previous web deployment.

### 4.4 Hub rollout

The current production hub count is **0 active**, so step 6 affects no running household today. Any hub that connects later is either pre-R1 (compatible, no version tag) or 1.1.0 (tagged in its start event).
