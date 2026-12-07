# Agir Home 2.0 — Security and Reliability Architecture (Phase 02)

Status: **proposal for review**. Findings below were verified read-only against the live schema (`pg_policies`, column grants, function definitions) and the deployed `agir-hub` edge function on 2026-12-07. Nothing has been changed.

## 1. Current posture

### 1.1 What is already sound

- RLS is enabled with membership checks through `SECURITY DEFINER` functions that use `search_path = ''`.
- `is_member()` honours `expires_at`, so guest access ends on time.
- `household_members` UPDATE is column-granted to `display_name` only, so members cannot change their own role or perms.
- `door_codes` are owner-only; hub tokens are readable only by the owner.
- Cameras are enforced server-side (`can_camera()` = subscription active + perm + not expired).
- The client already double-checks confirmations against permissions (`bekrafta()` re-runs `taNekad`).

### 1.2 Findings

| ID | Severity | Finding | Evidence |
|---|---|---|---|
| S1 | **High** | **Device permissions are client-only.** Any non-expired member, including a guest with `las: false`, can `insert into device_commands (… patch: {"on": false})` for the lock through the REST API. The hub executes every command without checking who sent it. | Policy "medlemmar skickar kommandon": `is_member(household_id) AND created_by = auth.uid()`; `agir-hub` `commands` action |
| S2 | **High** | **Alarm mode and automations are writable by any member.** `household_state` UPDATE requires only `is_member()`. A guest can set `data.alarm = 'off'`, replace automations, or take over the runner role. | Policy "medlemmar ändrar inställningar" |
| S3 | Medium | **Device state can be spoofed.** Members can upsert `device_state`, for example showing a lock as locked when it is not. Other phones trust it. | Policies on `device_state` |
| S4 | Medium | **Hub token**: stored in plaintext, never expires, cannot be rotated in the UI, has the same power as the hub, and is shared with `agir-push`. | `household_hub_tokens`, `agir-hub` |
| S5 | Medium | **Commands are lost on hub crash** (marked done on fetch). This is a safety issue for "lock at night" commands. | System G3 |
| S6 | Low | Edge functions answer `Access-Control-Allow-Origin: *`. With header-token auth this isn't exploitable through cookies, but it widens the surface. | `agir-hub` |
| S7 | Low | Confirmations for unlock and disarm are client-side closures. A modified client can skip them. This only matters once S1 is fixed. | `intents.ts` |
| S8 | Info | Door codes are stored in plaintext (they must be readable to program the lock). Access is already owner + hub only. | `door_codes` |

**S1 and S2 are the first thing Phase 03 should fix**, before new features are added (Roadmap §R1).

## 2. Authorization model

### 2.1 Roles and permissions

| Role | Today | Target |
|---|---|---|
| `agare` (owner) | All | All; manages members, integrations, critical automations |
| `medlem` | perms default true | Unchanged |
| `gast` | perms chosen by owner, expiry | Unchanged |
| `panel` **(new)** | — | A device member for Agir Wall and tablets; perms chosen by the owner; can never confirm critical actions |
| `installer` **(new, = elektrikerkod)** | — (migration `elektrikerkod` not applied) | Time-boxed (default 72 h); may register devices and rooms; cannot unlock, disarm, see cameras or read door codes |

Permission keys stay as they are (`ljus`, `varme`, `las`, `larm`, `kamera`, `ladd`); `perms` stays as `jsonb`. Capabilities map to keys through `device_capabilities.perm_key`.

### 2.2 `authorize_action` (single decision point)

```
authorize_action(hh, device, capability, command, actor_type, actor_ref) →
  1. Actor must be valid:
     user/ai → is_member(hh) (honours expiry)
     automation → automation enabled, created_by still a member, grant_role
     hub/integration → active integration with the needed scope
  2. Device must exist and be active in hh; capability writable; command valid.
  3. Permission:
     owner → allow
     else perm_key(capability, command) is null → allow
     else member.perms[perm_key] = false → deny
     ai: member.perms.ai.never contains perm_key → deny
  4. Criticality (lock.unlock, alarm_panel.disarm, valve.open, lock_codes.*):
     actor ai → confirm (and deny for channel voice/wall)
     actor panel → deny
     actor automation → allow only if automation.allow_critical (owner-set)
     actor user → allow (one tap in the UI is the confirmation; the UI may still add its own dialog)
  5. Rate limits.
```

RLS changes (applied in the order described in DB doc §6):

| Table | Old | New |
|---|---|---|
| `device_commands` | member INSERT | No direct INSERT; only `command_device()` (definer) inserts. SELECT stays for members. UPDATE: none for members (the hub acks via the edge function). |
| `device_state` | member INSERT/UPDATE | Writes only via `agir-hub` (service role) and via `report_local_state()` for phones without a hub. That RPC is restricted to demo devices and households without an active hub. |
| `household_state` | member UPDATE of the whole blob | Owner UPDATE; members write only non-critical, per-user fields through `set_household_setting(key, value)`, which uses an allow-list. Alarm mode changes only through `activate_scene` / `command_device` on the virtual `alarm` device. |
| `automations`, `scenes` | (in the blob) | Owner, or `medlem` when the definition contains no critical capability (checked in RPC) |

## 3. Automations and system actors

- An automation's commands are authorized with `actor_type = 'automation'`. The authority is `grant_role` (default `agare`) **as long as its creator is still a non-expired member**. When a guest's access expires, their automations stop.
- Critical actions in automations: **locking is allowed; unlocking and disarming are not**, unless the owner ticks "Tillåt upplåsning/avlarmning" on that specific automation. That setting is logged as an audit event.
- The hub's own system automations (autolock, eco, smart charging) are `automations` rows with `created_by = null` and `grant_role = 'system'`. The `system` grant cannot unlock or disarm.

## 4. Threat model (STRIDE summary)

| Threat | Asset | Control |
|---|---|---|
| Spoofing a member | Commands | Supabase Auth JWT; short access tokens; refresh-token revocation on member removal |
| Spoofing the hub | State, commands | Hashed scoped integration secret; rotation; `last_seen_at` / IP anomaly logged |
| Tampering with state | `device_state` | Hub-only writes; `seq` monotonic |
| Tampering with automations | `automations` | Owner-scoped RLS; versioned; audit event on every change |
| Repudiation | Unlocks, disarms | `device_commands.actor_*` + audit events kept 2 years |
| Information disclosure | Camera, presence, door codes | `can_camera`; presence only to members; door codes owner + hub; AI context excludes them |
| DoS | Command queue, push | Rate limits in RPCs (30 commands/10 s/member), hub log cap (existing 300/day), push dedupe |
| Elevation of privilege | Perms | Column grants (existing); `set_member` owner-only (existing); `authorize_action` server-side (new) |
| Prompt injection | AI | Plans are data; validation + authorization + server-side confirmation (AI doc §4) |
| Physical / local network | HA, Thread | HA long-lived token stays on the hub; Thread network key in HA; Matter device attestation |

## 5. Secrets and credentials

| Secret | Where | Rotation |
|---|---|---|
| Hub integration secret | `integrations.secret_hash` (SHA-256), plaintext only in the add-on config | Owner UI "Byt hubbnyckel": a new secret, with 24 h overlap |
| Legacy hub token | `household_hub_tokens` | Accepted until the hub upgrades, then disabled per household (not deleted) |
| HA long-lived token | Hub add-on options (never in the cloud) | HA UI |
| VAPID keys | `agir_get_vapid` / `agir_set_vapid` (definer) | Manual |
| LLM API key | Edge function secret | Provider console |
| Supabase service role | Edge functions only | Supabase dashboard |

The hub authenticates with `Authorization: Agir-Hub <integration_id>.<secret>`. The edge function looks up the row by id and compares hashes in constant time.

## 6. Reliability

### 6.1 Failure modes

| Failure | Behaviour today | Target behaviour |
|---|---|---|
| **Internet down** (home) | Phones on the LAN control HA directly; the hub runs automations; cloud sync stops | Same, plus the hub queues events, state and energy locally and uploads later; local commands are recorded and synced as `executed_by=client` |
| **Supabase down** | App falls back to demo/local; remote control impossible | Same; the UI shows "Molnet svarar inte – styr hemifrån fungerar" |
| **Hub down** | Phone runner takes over automations when elected | Phone runner fallback after 3 min of hub silence (unchanged), with execution dedupe; owner notified after 15 min |
| **HA down** | Commands fail silently in the hub log | Commands ack `failed` with `HA_UNAVAILABLE`; `DeviceOffline` for all devices; owner notified |
| **Thread device offline** | Shows last state | Greyed out with "senast sedd"; critical devices notify |
| **Duplicate delivery** | Possible double execution on the phone/hub race | Command id dedupe + execution `dedupe_key` |
| **Clock skew** | Not handled | Server time in the snapshot; hub rejects jobs if NTP is unsynced by more than 60 s |

### 6.2 Observability

- Hub heartbeat every 5 min (existing) extended with: version, HA reachable, Thread border router status, queue depth, the oldest unsent item and NTP status.
- `device_commands` gives a latency distribution (`created_at` → `done_at`). A weekly reliability line goes into the existing "Veckan som gick" summary (for example "99 % av kommandona klara inom 2 s").
- Edge function errors go to Supabase logs; there is no third-party telemetry, by privacy choice.

### 6.3 Backups and recovery

- Supabase daily backups (platform). Point-in-time recovery is a plan decision for the owner.
- The app's existing backup/export (`t14` covers it) remains for user-level export.
- Hub: `/data` queue and config are included in the HA backup.

## 7. Privacy (GDPR)

| Data | Basis | Retention | Notes |
|---|---|---|---|
| Presence (home/away) | Contract (household feature) | Current value only + events 90 days | Location coordinates stay on the phone; only home/away is sent (existing) |
| Camera clips | Contract + subscription | Existing storage rules | Unchanged |
| Energy data | Contract | Raw 30 days; hourly kept while the account exists | Export on request |
| AI input text | Consent (opt-in) | 30 days, then nulled | **Owner decision needed**: LLM processing location; the privacy policy must be updated before enabling |
| Audit events | Legitimate interest (security) | 2 years | |

Account deletion: `households` deletion cascades (existing FKs); a new `delete_household()` RPC requires the owner and a typed confirmation.
