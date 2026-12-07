-- =====================================================================================================
-- Agir Home 2.0 · Release 1 · Migration 1 of 2: SECURITY FOUNDATION (additive)
--
-- Status: PROPOSAL. Not applied to production. Requires explicit owner approval before `apply_migration`.
--
-- Adds the server-side authorization boundary next to the existing schema, without changing any
-- existing policy, column or row:
--   * public.devices                 device registry (what kind a device id really is, HA entity binding)
--   * public.command_confirmations   single-use, user/device/operation/channel-bound confirmations (60 s)
--   * public.security_events         append-only security audit log (owner-readable)
--   * public.join_attempts           invite-code attempts (rate limiting, used by migration 2)
--   * new nullable/defaulted columns on device_commands (lifecycle) and device_state (integrity)
--   * RPCs: authorize_device_command, request_confirmation, command_device, set_alarm_mode,
--           report_device_state, claim_device_command, complete_device_command
--   * service-role-only hub RPCs: hub_claim_commands, hub_ack_commands, hub_report_states, hub_presence
--   * audit triggers on household_members; registry sync trigger on household_state
--
-- Existing clients keep working unchanged after this migration. The old permissive write paths are
-- closed by migration 2 (20261208100100_r1_security_enforcement.sql), after the new client is live.
-- Rollback: supabase/rollback/20261208100000_r1_security_foundation.down.sql
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------------

create table if not exists public.devices (
  household_id uuid not null references public.households(id) on delete cascade,
  device_id text not null check (char_length(device_id) between 1 and 40),
  kind text not null check (char_length(kind) <= 20),
  variant text check (variant is null or char_length(variant) <= 20),
  ha_entity text check (ha_entity is null or char_length(ha_entity) <= 120),
  source text not null default 'builtin' check (source in ('builtin', 'extra', 'ha', 'system')),
  updated_at timestamptz not null default now(),
  primary key (household_id, device_id)
);
alter table public.devices enable row level security;
drop policy if exists "medlemmar ser enhetsregistret" on public.devices;
create policy "medlemmar ser enhetsregistret" on public.devices for select to authenticated using (public.is_member(household_id));
revoke insert, update, delete, truncate on public.devices from anon, authenticated;

create table if not exists public.command_confirmations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null,
  op text not null,
  command_hash text not null,
  channel text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists command_confirmations_user on public.command_confirmations (user_id, created_at desc);
alter table public.command_confirmations enable row level security;
-- No policies: only the SECURITY DEFINER functions below read or write confirmations.
revoke all on public.command_confirmations from anon, authenticated;

create table if not exists public.security_events (
  id bigint generated always as identity primary key,
  household_id uuid references public.households(id) on delete cascade,
  at timestamptz not null default now(),
  user_id uuid,
  kind text not null check (char_length(kind) <= 60),
  detail jsonb not null default '{}'::jsonb
);
create index if not exists security_events_hh_at on public.security_events (household_id, at desc);
alter table public.security_events enable row level security;
drop policy if exists "ägaren ser säkerhetsloggen" on public.security_events;
create policy "ägaren ser säkerhetsloggen" on public.security_events for select to authenticated using (public.is_owner(household_id));
revoke insert, update, delete, truncate on public.security_events from anon, authenticated;

create table if not exists public.join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  at timestamptz not null default now(),
  ok boolean not null
);
create index if not exists join_attempts_user_at on public.join_attempts (user_id, at desc);
alter table public.join_attempts enable row level security;
revoke all on public.join_attempts from anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 2. New columns (all nullable or defaulted; existing rows and existing clients are unaffected)
-- ---------------------------------------------------------------------------------------------------

alter table public.device_commands
  add column if not exists status text not null default 'queued',
  add column if not exists idempotency_key text,
  add column if not exists channel text,
  add column if not exists op text,
  add column if not exists authorized_at timestamptz,
  add column if not exists expires_at timestamptz,
  add column if not exists claimed_by text,
  add column if not exists claimed_at timestamptz,
  add column if not exists attempts smallint not null default 0,
  add column if not exists error_code text,
  add column if not exists updated_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'device_commands_status_check') then
    alter table public.device_commands add constraint device_commands_status_check
      check (status in ('queued', 'claimed', 'succeeded', 'failed', 'expired', 'rejected', 'cancelled'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'device_commands_idem_len') then
    alter table public.device_commands add constraint device_commands_idem_len
      check (idempotency_key is null or char_length(idempotency_key) between 8 and 80);
  end if;
end $$;
create unique index if not exists device_commands_idem on public.device_commands (household_id, idempotency_key) where idempotency_key is not null;
create index if not exists device_commands_claimable on public.device_commands (household_id, created_at) where status = 'queued' and authorized_at is not null;

-- device_state: `state` keeps its meaning for the UI (last known state). New columns say where it came from.
--   source     'hub' (trusted device feedback) | 'client' (observed by the owner's phone) | 'simulated' (demo device) | 'legacy'
--   confirmed  true only when written by trusted device feedback (the hub)
--   requested  the last authorized requested state, until the device confirms it
alter table public.device_state
  add column if not exists source text not null default 'legacy',
  add column if not exists confirmed boolean not null default false,
  add column if not exists online boolean,
  add column if not exists last_seen_at timestamptz,
  add column if not exists requested jsonb,
  add column if not exists requested_at timestamptz,
  add column if not exists requested_by uuid,
  add column if not exists last_command_id bigint,
  add column if not exists last_error text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'device_state_source_check') then
    alter table public.device_state add constraint device_state_source_check check (source in ('hub', 'client', 'simulated', 'legacy'));
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------
-- 3. Internal helpers (not callable by clients)
-- ---------------------------------------------------------------------------------------------------

create or replace function public.agir_log_security(p_household uuid, p_user uuid, p_kind text, p_detail jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.security_events (household_id, user_id, kind, detail) values (p_household, p_user, p_kind, coalesce(p_detail, '{}'::jsonb));
$$;

-- The caller's membership row, only if not expired.
create or replace function public.agir_member(p_household uuid, p_user uuid)
returns table (role text, perms jsonb) language sql stable security definer set search_path = '' as $$
  select m.role, m.perms from public.household_members m
  where m.household_id = p_household and m.user_id = p_user and (m.expires_at is null or m.expires_at > now());
$$;

-- Built-in placements (src/home/model.ts PLACEMENTS). tests/registry.test.ts keeps this list in sync with the code.
create or replace function public.agir_builtin_devices()
returns table (device_id text, kind text, variant text) language sql immutable set search_path = '' as $$
  values
    ('l1', 'light', null::text), ('h1', 'heat', null), ('w1', 'window', null), ('b1', 'blind', null),
    ('l2', 'light', null), ('st1', 'strip', null), ('h2', 'heat', null), ('p2', 'plug', 'onoff'),
    ('m1', 'media', null), ('l3', 'light', null), ('r1', 'relay', null), ('h3', 'heat', null),
    ('s1', 'leak', null), ('l4', 'light', null), ('mo1', 'motion', null), ('bt1', 'button', 'push'),
    ('k1', 'lock', null), ('r2', 'relay', null), ('c1', 'camera', null), ('e1', 'charger', null),
    ('alarm', 'alarm', null)
$$;

-- Kind implied by a Home Assistant entity domain (used for HA-mapped ids the registry does not know).
create or replace function public.agir_kind_from_entity(p_entity text)
returns text language sql immutable set search_path = '' as $$
  select case split_part(coalesce(p_entity, ''), '.', 1)
    when 'lock' then 'lock' when 'alarm_control_panel' then 'alarm' when 'light' then 'light'
    when 'climate' then 'heat' when 'cover' then 'blind' when 'switch' then 'relay' when 'fan' then 'relay'
    when 'camera' then 'camera' when 'media_player' then 'media' when 'valve' then 'leak'
    else 'other' end
$$;

-- Rebuild the registry for one household from the built-ins and the owner-controlled `extra` / `haMap`
-- in household_state. Never deletes rows.
create or replace function public.agir_sync_devices(p_household uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare d jsonb; x jsonb; k text; v text;
begin
  select data into d from public.household_state where household_id = p_household;
  d := coalesce(d, '{}'::jsonb);
  insert into public.devices (household_id, device_id, kind, variant, source)
    select p_household, b.device_id, b.kind, b.variant, case when b.device_id = 'alarm' then 'system' else 'builtin' end
    from public.agir_builtin_devices() b
  on conflict (household_id, device_id) do nothing;
  if jsonb_typeof(d->'extra') = 'array' then
    for x in select * from jsonb_array_elements(d->'extra') loop
      if jsonb_typeof(x->'id') = 'string' and jsonb_typeof(x->'kind') = 'string' and char_length(x->>'id') between 1 and 40 then
        insert into public.devices (household_id, device_id, kind, variant, source)
          values (p_household, x->>'id', left(x->>'kind', 20), left(x->>'variant', 20), 'extra')
        on conflict (household_id, device_id) do update
          set kind = excluded.kind, variant = excluded.variant, updated_at = now()
          where public.devices.source = 'extra';
      end if;
    end loop;
  end if;
  if jsonb_typeof(d->'haMap') = 'object' then
    for k, v in select key, value #>> '{}' from jsonb_each(d->'haMap') loop
      if char_length(k) between 1 and 40 and v is not null then
        insert into public.devices (household_id, device_id, kind, ha_entity, source)
          values (p_household, k, public.agir_kind_from_entity(v), left(v, 120), 'ha')
        on conflict (household_id, device_id) do update set ha_entity = excluded.ha_entity, updated_at = now();
      end if;
    end loop;
    -- A device that is no longer mapped to Home Assistant is a demo device again.
    update public.devices set ha_entity = null, updated_at = now()
      where household_id = p_household and ha_entity is not null and not ((d->'haMap') ? device_id);
  else
    update public.devices set ha_entity = null, updated_at = now() where household_id = p_household and ha_entity is not null;
  end if;
end $$;

-- What a command does and which permission it needs. Mirrors tillats() in src/state/store.ts, plus:
--   * an HA `lock.*` entity is always treated as a lock, whatever the registry says (remap protection)
--   * unknown device kinds are owner-only
create or replace function public.agir_classify(p_kind text, p_variant text, p_entity text, p_patch jsonb)
returns table (eff_kind text, perm text, op text, critical boolean) language plpgsql immutable set search_path = '' as $$
declare k text := p_kind; dom text := split_part(coalesce(p_entity, ''), '.', 1);
begin
  if dom = 'lock' then k := 'lock'; elsif dom = 'alarm_control_panel' then k := 'alarm'; end if;
  eff_kind := k; critical := false; op := 'set'; perm := null;
  if k in ('light', 'strip') or (k = 'plug' and p_variant = 'dim') then perm := 'ljus';
  elsif k = 'heat' then perm := 'varme';
  elsif k = 'charger' then perm := 'ladd';
  elsif k = 'lock' then
    if p_patch->'on' = 'false'::jsonb then op := 'unlock'; perm := 'las'; critical := true;
    elsif p_patch->'on' = 'true'::jsonb then op := 'lock';
    end if;
  elsif k = 'alarm' then op := 'alarm'; perm := 'larm'; critical := true;
  elsif k in ('window', 'blind', 'media', 'relay', 'plug', 'motion', 'button', 'leak', 'camera') then null;
  else perm := '__owner';
  end if;
  return next;
end $$;

-- Only the keys the app sends to devices, with sane types and size.
create or replace function public.agir_valid_patch(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'object' and p <> '{}'::jsonb and pg_column_size(p) < 2000
    and not exists (select 1 from jsonb_object_keys(p) k where k not in ('on', 'value', 'tone', 'mode', 'charging'))
    and (not p ? 'on' or jsonb_typeof(p->'on') = 'boolean')
    and (not p ? 'charging' or jsonb_typeof(p->'charging') = 'boolean')
    and (not p ? 'value' or (jsonb_typeof(p->'value') = 'number' and (p->>'value')::numeric between -50 and 1000))
    and (not p ? 'tone' or p->>'tone' in ('warm', 'neutral', 'cool', 'auto'))
    and (not p ? 'mode' or (jsonb_typeof(p->'mode') = 'string' and char_length(p->>'mode') <= 20))
$$;

create or replace function public.agir_command_hash(p_device text, p_op text, p_patch jsonb)
returns text language sql immutable set search_path = '' as $$
  select md5(p_device || '|' || p_op || '|' || coalesce(p_patch::text, ''))
$$;

-- The single authorization decision for device commands.
-- Returns decision 'allow' | 'confirm' | 'deny' with a machine-readable reason.
create or replace function public.agir_authorize(p_household uuid, p_user uuid, p_device text, p_patch jsonb, p_channel text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  mem record; dev record; c record; alarm text;
  res jsonb;
begin
  if p_user is null then return jsonb_build_object('decision', 'deny', 'reason', 'unauthenticated'); end if;
  select * into mem from public.agir_member(p_household, p_user);
  if not found then return jsonb_build_object('decision', 'deny', 'reason', 'not_member'); end if;
  if p_channel is null or p_channel not in ('app', 'ai', 'wall', 'voice', 'automation') then
    return jsonb_build_object('decision', 'deny', 'reason', 'invalid_channel');
  end if;
  select * into dev from public.devices d where d.household_id = p_household and d.device_id = p_device;
  if not found then return jsonb_build_object('decision', 'deny', 'reason', 'device_not_found'); end if;
  if not public.agir_valid_patch(p_patch) then return jsonb_build_object('decision', 'deny', 'reason', 'invalid_command'); end if;
  select * into c from public.agir_classify(dev.kind, dev.variant, dev.ha_entity, p_patch);
  res := jsonb_build_object('op', c.op, 'perm', c.perm, 'critical', c.critical, 'kind', c.eff_kind, 'real', dev.ha_entity is not null);
  if c.eff_kind = 'alarm' then
    return res || jsonb_build_object('decision', 'deny', 'reason', 'use_set_alarm_mode');
  end if;
  if mem.role <> 'agare' and c.perm is not null then
    if c.perm = '__owner' or coalesce((mem.perms->>c.perm)::boolean, true) = false then
      return res || jsonb_build_object('decision', 'deny', 'reason', 'no_permission');
    end if;
  end if;
  -- Current security state: unlocking while the alarm is fully armed needs the alarm permission too.
  if c.op = 'unlock' and mem.role <> 'agare' then
    select coalesce(s.data->>'alarm', 'off') into alarm from public.household_state s where s.household_id = p_household;
    if coalesce(alarm, 'off') = 'full' and coalesce((mem.perms->>'larm')::boolean, true) = false then
      return res || jsonb_build_object('decision', 'deny', 'reason', 'alarm_armed');
    end if;
  end if;
  if c.critical then
    if p_channel in ('wall', 'voice') then return res || jsonb_build_object('decision', 'deny', 'reason', 'channel_not_allowed'); end if;
    if p_channel = 'automation' then return res || jsonb_build_object('decision', 'deny', 'reason', 'automation_not_allowed'); end if;
    return res || jsonb_build_object('decision', 'confirm', 'reason', 'critical_requires_confirmation');
  end if;
  return res || jsonb_build_object('decision', 'allow', 'reason', null);
end $$;

-- Alarm decisions. Arming needs `larm`; disarming is critical.
-- Channel 'presence' (arrive-home automation run by the runner phone): disarm is allowed without a confirmation
-- only when auto-presence is enabled, the caller is an owner/adult with `larm`, AND a member who may disarm has been
-- registered as home in the last 15 minutes. A guest marking themself home never qualifies.
create or replace function public.agir_authorize_alarm(p_household uuid, p_user uuid, p_mode text, p_channel text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare mem record; cur text; auto_ok boolean; home_ok boolean; res jsonb;
begin
  if p_user is null then return jsonb_build_object('decision', 'deny', 'reason', 'unauthenticated'); end if;
  select * into mem from public.agir_member(p_household, p_user);
  if not found then return jsonb_build_object('decision', 'deny', 'reason', 'not_member'); end if;
  if p_mode is null or p_mode not in ('off', 'perimeter', 'full') then return jsonb_build_object('decision', 'deny', 'reason', 'invalid_command'); end if;
  if p_channel is null or p_channel not in ('app', 'ai', 'wall', 'voice', 'automation', 'presence') then
    return jsonb_build_object('decision', 'deny', 'reason', 'invalid_channel');
  end if;
  select coalesce(s.data->>'alarm', 'off'), coalesce((s.data->>'autoNarvaro')::boolean, true)
    into cur, auto_ok from public.household_state s where s.household_id = p_household;
  cur := coalesce(cur, 'off');
  res := jsonb_build_object('op', case when p_mode = 'off' then 'disarm' else 'arm' end, 'perm', 'larm', 'current', cur);
  if mem.role <> 'agare' and coalesce((mem.perms->>'larm')::boolean, true) = false then
    return res || jsonb_build_object('decision', 'deny', 'reason', 'no_permission', 'critical', p_mode = 'off');
  end if;
  if p_mode <> 'off' or cur = 'off' then
    return res || jsonb_build_object('decision', 'allow', 'reason', null, 'critical', false);
  end if;
  -- Disarming an armed alarm.
  res := res || jsonb_build_object('critical', true);
  if p_channel in ('wall', 'voice') then return res || jsonb_build_object('decision', 'deny', 'reason', 'channel_not_allowed'); end if;
  if p_channel = 'automation' then return res || jsonb_build_object('decision', 'deny', 'reason', 'automation_not_allowed'); end if;
  if p_channel = 'presence' then
    -- Someone who may disarm (owner, or a current member with `larm`) has just been registered as home.
    -- Presence rows are written by each member for themself, so this person could also disarm in the app.
    select exists (select 1 from public.member_presence p join public.household_members m
        on m.household_id = p.household_id and m.user_id = p.user_id
      where p.household_id = p_household and p.hemma and p.updated_at > now() - interval '15 minutes'
        and (m.expires_at is null or m.expires_at > now())
        and (m.role = 'agare' or coalesce((m.perms->>'larm')::boolean, true))) into home_ok;
    if mem.role not in ('agare', 'vuxen') then home_ok := false; end if;
    if coalesce(auto_ok, true) and home_ok then return res || jsonb_build_object('decision', 'allow', 'reason', 'presence'); end if;
    return res || jsonb_build_object('decision', 'deny', 'reason', 'presence_not_verified');
  end if;
  return res || jsonb_build_object('decision', 'confirm', 'reason', 'critical_requires_confirmation');
end $$;

create or replace function public.agir_consume_confirmation(p_id uuid, p_household uuid, p_user uuid, p_device text, p_op text, p_hash text, p_channel text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if p_id is null then return false; end if;
  update public.command_confirmations set used_at = now()
    where id = p_id and household_id = p_household and user_id = p_user and device_id = p_device and op = p_op
      and command_hash = p_hash and channel = p_channel and used_at is null and expires_at > now();
  get diagnostics n = row_count;
  return n = 1;
end $$;

create or replace function public.agir_error(p_code text, p_reason text, p_extra jsonb default '{}'::jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('ok', false, 'error', p_code, 'reason', p_reason) || coalesce(p_extra, '{}'::jsonb)
$$;

-- Is a hub currently the runner for this household? (heartbeat within 10 minutes)
create or replace function public.agir_hub_active(p_household uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.data->>'runner' = 'hub' and coalesce((s.data->>'hubSeen')::bigint, 0) > (extract(epoch from now()) * 1000 - 600000)
    from public.household_state s where s.household_id = p_household), false)
$$;

-- ---------------------------------------------------------------------------------------------------
-- 4. Client RPCs (role authenticated). Denials are returned as {ok:false,...} so that the audit row commits.
-- ---------------------------------------------------------------------------------------------------

-- Pure decision, no side effects. Lets the UI hide or mark controls; it never replaces the server check.
create or replace function public.authorize_device_command(p_household uuid, p_device text, p_patch jsonb, p_channel text default 'app')
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.agir_authorize(p_household, auth.uid(), p_device, p_patch, p_channel)
$$;

-- Step 1 of a sensitive operation: the user has explicitly confirmed in the UI; the server issues a
-- single-use confirmation bound to user + household + device + operation + exact command + channel, valid 60 s.
create or replace function public.request_confirmation(p_household uuid, p_device text, p_patch jsonb, p_channel text default 'app')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); d jsonb; mode text; op text; id_ uuid; exp timestamptz; recent int;
begin
  if p_device = 'alarm' then
    mode := p_patch->>'mode';
    d := public.agir_authorize_alarm(p_household, uid, mode, p_channel);
    if p_channel = 'presence' then d := d || jsonb_build_object('decision', 'deny', 'reason', 'invalid_channel'); end if;
    op := d->>'op';
  else
    d := public.agir_authorize(p_household, uid, p_device, p_patch, p_channel);
    op := d->>'op';
  end if;
  if d->>'decision' = 'deny' then
    perform public.agir_log_security(p_household, uid, 'confirmation_denied', jsonb_build_object('device', p_device, 'op', op, 'channel', p_channel, 'reason', d->>'reason'));
    return public.agir_error('AUTHZ_DENIED', d->>'reason');
  end if;
  if d->>'decision' <> 'confirm' then return public.agir_error('CONFIRMATION_NOT_NEEDED', d->>'reason'); end if;
  select count(*) into recent from public.command_confirmations c where c.user_id = uid and c.created_at > now() - interval '1 minute';
  if recent >= 10 then return public.agir_error('RATE_LIMITED', 'too_many_confirmations'); end if;
  exp := now() + interval '60 seconds';
  insert into public.command_confirmations (household_id, user_id, device_id, op, command_hash, channel, expires_at)
    values (p_household, uid, p_device, op, public.agir_command_hash(p_device, op, p_patch), p_channel, exp)
    returning id into id_;
  return jsonb_build_object('ok', true, 'confirmation_id', id_, 'expires_at', exp, 'op', op);
end $$;

-- The only way a client creates a device command.
create or replace function public.command_device(
  p_household uuid, p_device text, p_patch jsonb,
  p_idempotency_key text default null, p_channel text default 'app', p_confirmation uuid default null, p_client text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid(); d jsonb; ex record; n int; cid bigint; real_ boolean; st text; exp timestamptz;
begin
  if uid is null then return public.agir_error('UNAUTHENTICATED', 'unauthenticated'); end if;
  if p_idempotency_key is not null then
    if char_length(p_idempotency_key) not between 8 and 80 then return public.agir_error('VALIDATION', 'idempotency_key'); end if;
    select c.id, c.status, c.created_by, c.device_id into ex from public.device_commands c
      where c.household_id = p_household and c.idempotency_key = p_idempotency_key;
    if found then
      if ex.created_by is distinct from uid or ex.device_id <> p_device then return public.agir_error('CONFLICT', 'idempotency_key_reused'); end if;
      return jsonb_build_object('ok', true, 'command_id', ex.id, 'status', ex.status, 'replayed', true);
    end if;
  end if;
  select count(*) into n from public.device_commands c where c.created_by = uid and c.created_at > now() - interval '10 seconds';
  if n >= 30 then return public.agir_error('RATE_LIMITED', 'too_many_commands'); end if;

  d := public.agir_authorize(p_household, uid, p_device, p_patch, p_channel);
  if d->>'decision' = 'deny' then
    perform public.agir_log_security(p_household, uid, 'command_denied', jsonb_build_object('device', p_device, 'op', d->>'op', 'channel', p_channel, 'reason', d->>'reason'));
    return public.agir_error(case d->>'reason' when 'device_not_found' then 'DEVICE_NOT_FOUND' when 'invalid_command' then 'VALIDATION' else 'AUTHZ_DENIED' end, d->>'reason');
  end if;
  if d->>'decision' = 'confirm' then
    if p_confirmation is null then
      return public.agir_error('CONFIRMATION_REQUIRED', d->>'reason', jsonb_build_object('op', d->>'op'));
    end if;
    if not public.agir_consume_confirmation(p_confirmation, p_household, uid, p_device, d->>'op',
        public.agir_command_hash(p_device, d->>'op', p_patch), p_channel) then
      perform public.agir_log_security(p_household, uid, 'confirmation_invalid', jsonb_build_object('device', p_device, 'op', d->>'op', 'channel', p_channel));
      return public.agir_error('CONFIRMATION_INVALID', 'confirmation_invalid');
    end if;
  end if;

  real_ := coalesce((d->>'real')::boolean, false);
  -- Demo devices have nothing to execute: the authorized command is the new simulated state.
  st := case when real_ then 'queued' else 'succeeded' end;
  exp := now() + case when (d->>'critical')::boolean then interval '60 seconds' else interval '10 minutes' end;
  insert into public.device_commands (household_id, device_id, patch, created_by, client, status, idempotency_key, channel, op,
      authorized_at, expires_at, done_at, updated_at)
    values (p_household, p_device, p_patch, uid, left(coalesce(p_client, ''), 40), st, p_idempotency_key, p_channel, d->>'op',
      now(), exp, case when real_ then null else now() end, now())
    returning id into cid;
  if real_ then
    insert into public.device_state as s (household_id, device_id, state, requested, requested_at, requested_by, last_command_id, source)
      values (p_household, p_device, '{}'::jsonb, p_patch, now(), uid, cid, 'legacy')
    on conflict (household_id, device_id) do update
      set requested = excluded.requested, requested_at = now(), requested_by = uid, last_command_id = cid, last_error = null;
  else
    insert into public.device_state as s (household_id, device_id, state, updated_at, client, source, confirmed, last_command_id)
      values (p_household, p_device, p_patch, now(), left(coalesce(p_client, ''), 40), 'simulated', false, cid)
    on conflict (household_id, device_id) do update
      set state = s.state || p_patch, updated_at = now(), client = excluded.client, source = 'simulated', confirmed = false,
          last_command_id = cid, requested = null, last_error = null;
  end if;
  if (d->>'critical')::boolean then
    perform public.agir_log_security(p_household, uid, 'critical_command', jsonb_build_object('device', p_device, 'op', d->>'op', 'channel', p_channel, 'command_id', cid));
  end if;
  return jsonb_build_object('ok', true, 'command_id', cid, 'status', st, 'simulated', not real_, 'expires_at', exp, 'replayed', false);
end $$;

-- The only way a client changes the alarm mode (household_state.data.alarm).
create or replace function public.set_alarm_mode(
  p_household uuid, p_mode text, p_idempotency_key text default null, p_channel text default 'app',
  p_confirmation uuid default null, p_client text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); d jsonb; ex record; cid bigint; patch jsonb := jsonb_build_object('mode', p_mode);
begin
  if uid is null then return public.agir_error('UNAUTHENTICATED', 'unauthenticated'); end if;
  if p_idempotency_key is not null then
    select c.id, c.status, c.created_by into ex from public.device_commands c
      where c.household_id = p_household and c.idempotency_key = p_idempotency_key;
    if found then
      if ex.created_by is distinct from uid then return public.agir_error('CONFLICT', 'idempotency_key_reused'); end if;
      return jsonb_build_object('ok', true, 'command_id', ex.id, 'status', ex.status, 'replayed', true);
    end if;
  end if;
  d := public.agir_authorize_alarm(p_household, uid, p_mode, p_channel);
  if d->>'decision' = 'deny' then
    perform public.agir_log_security(p_household, uid, 'alarm_denied', jsonb_build_object('mode', p_mode, 'channel', p_channel, 'reason', d->>'reason'));
    return public.agir_error(case d->>'reason' when 'invalid_command' then 'VALIDATION' else 'AUTHZ_DENIED' end, d->>'reason');
  end if;
  if d->>'decision' = 'confirm' then
    if p_confirmation is null then return public.agir_error('CONFIRMATION_REQUIRED', d->>'reason', jsonb_build_object('op', 'disarm')); end if;
    if not public.agir_consume_confirmation(p_confirmation, p_household, uid, 'alarm', 'disarm',
        public.agir_command_hash('alarm', 'disarm', patch), p_channel) then
      perform public.agir_log_security(p_household, uid, 'confirmation_invalid', jsonb_build_object('device', 'alarm', 'op', 'disarm', 'channel', p_channel));
      return public.agir_error('CONFIRMATION_INVALID', 'confirmation_invalid');
    end if;
  end if;
  insert into public.household_state as s (household_id, data, updated_at, updated_by, client_id)
    values (p_household, jsonb_build_object('alarm', p_mode), now(), uid, nullif(left(coalesce(p_client, ''), 40), ''))
  on conflict (household_id) do update
    set data = jsonb_set(coalesce(s.data, '{}'::jsonb), '{alarm}', to_jsonb(p_mode)), updated_at = now(), updated_by = uid,
        client_id = excluded.client_id;
  insert into public.device_commands (household_id, device_id, patch, created_by, client, status, idempotency_key, channel, op,
      authorized_at, expires_at, done_at, updated_at)
    values (p_household, 'alarm', patch, uid, left(coalesce(p_client, ''), 40), 'succeeded', p_idempotency_key, p_channel, d->>'op',
      now(), now(), now(), now())
    returning id into cid;
  if d->>'op' = 'disarm' and d->>'current' <> 'off' then
    perform public.agir_log_security(p_household, uid, 'alarm_disarmed', jsonb_build_object('channel', p_channel, 'command_id', cid, 'via', d->>'reason'));
  end if;
  return jsonb_build_object('ok', true, 'command_id', cid, 'status', 'succeeded', 'mode', p_mode, 'replayed', false);
end $$;

-- Clients report device state they observe or simulate. Never establishes confirmed physical state.
--   demo device  : accepted as 'simulated' if the caller may make that change; critical transitions
--                  (e.g. a lock becoming unlocked) are only possible through command_device.
--   real device  : accepted as 'client' (unconfirmed) only from an owner/adult who may control it, and only when no
--                  hub is active.
create or replace function public.report_device_state(p_household uuid, p_rows jsonb, p_client text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid(); mem record; r jsonb; dev record; cur jsonb; diff jsonb; d jsonb; perm_ text;
  accepted int := 0; rejected jsonb := '[]'::jsonb; hub boolean := public.agir_hub_active(p_household);
begin
  select * into mem from public.agir_member(p_household, uid);
  if uid is null or not found then return public.agir_error('AUTHZ_DENIED', 'not_member'); end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 100 then return public.agir_error('VALIDATION', 'rows'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(r->'state') <> 'object' or pg_column_size(r->'state') > 4000 then
      rejected := rejected || jsonb_build_object('device_id', r->>'device_id', 'reason', 'invalid_state'); continue;
    end if;
    select * into dev from public.devices x where x.household_id = p_household and x.device_id = r->>'device_id';
    if not found then rejected := rejected || jsonb_build_object('device_id', r->>'device_id', 'reason', 'device_not_found'); continue; end if;
    if dev.kind = 'alarm' then rejected := rejected || jsonb_build_object('device_id', dev.device_id, 'reason', 'use_set_alarm_mode'); continue; end if;
    if dev.ha_entity is not null then
      -- Real device: only an owner/adult phone that may control the device reports it, and only while no hub is
      -- active (the hub is the trusted source then). The row is never marked confirmed.
      select c.perm into perm_ from public.agir_classify(dev.kind, dev.variant, dev.ha_entity, '{"on":false}'::jsonb) c;
      if hub or mem.role not in ('agare', 'vuxen')
         or (mem.role <> 'agare' and perm_ is not null and (perm_ = '__owner' or coalesce((mem.perms->>perm_)::boolean, true) = false)) then
        rejected := rejected || jsonb_build_object('device_id', dev.device_id, 'reason', 'not_trusted'); continue;
      end if;
      insert into public.device_state as s (household_id, device_id, state, updated_at, client, source, confirmed, last_seen_at)
        values (p_household, dev.device_id, r->'state', now(), left(coalesce(p_client, ''), 40), 'client', false, now())
      on conflict (household_id, device_id) do update
        set state = excluded.state, updated_at = now(), client = excluded.client, source = 'client', confirmed = false, last_seen_at = now();
      accepted := accepted + 1; continue;
    end if;
    -- Demo device: authorize the fields that actually change.
    select s.state into cur from public.device_state s where s.household_id = p_household and s.device_id = dev.device_id;
    cur := coalesce(cur, '{}'::jsonb);
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into diff
      from jsonb_each(r->'state') e where e.key in ('on', 'value', 'tone', 'mode', 'charging') and cur->e.key is distinct from e.value;
    if diff <> '{}'::jsonb then
      d := public.agir_authorize(p_household, uid, dev.device_id, diff, 'app');
      if d->>'decision' <> 'allow' then
        rejected := rejected || jsonb_build_object('device_id', dev.device_id,
          'reason', case when d->>'decision' = 'confirm' then 'requires_command' else d->>'reason' end);
        continue;
      end if;
    end if;
    insert into public.device_state as s (household_id, device_id, state, updated_at, client, source, confirmed)
      values (p_household, dev.device_id, r->'state', now(), left(coalesce(p_client, ''), 40), 'simulated', false)
    on conflict (household_id, device_id) do update
      set state = excluded.state, updated_at = now(), client = excluded.client, source = 'simulated', confirmed = false;
    accepted := accepted + 1;
  end loop;
  if exists (select 1 from jsonb_array_elements(rejected) x where x->>'reason' in ('no_permission', 'requires_command', 'not_trusted', 'alarm_armed', '__owner')) then
    perform public.agir_log_security(p_household, uid, 'state_report_rejected', jsonb_build_object('rejected', rejected));
  end if;
  return jsonb_build_object('ok', true, 'accepted', accepted, 'rejected', rejected);
end $$;

-- A runner phone (owner or adult with Home Assistant) takes an authorized command to execute.
-- The command's creator is re-authorized at claim time (membership may have expired since).
create or replace function public.claim_device_command(p_household uuid, p_command_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); mem record; c record; d jsonb;
begin
  select * into mem from public.agir_member(p_household, uid);
  if uid is null or not found or mem.role not in ('agare', 'vuxen') then return public.agir_error('AUTHZ_DENIED', 'runner_not_allowed'); end if;
  select * into c from public.device_commands x where x.id = p_command_id and x.household_id = p_household for update;
  if not found then return public.agir_error('NOT_FOUND', 'command_not_found'); end if;
  if c.status <> 'queued' or c.authorized_at is null then return public.agir_error('NOT_CLAIMABLE', coalesce(c.status, 'unknown')); end if;
  if c.expires_at is not null and c.expires_at <= now() then
    update public.device_commands set status = 'expired', done_at = now(), updated_at = now() where id = c.id;
    return public.agir_error('EXPIRED', 'expired');
  end if;
  d := public.agir_authorize(p_household, c.created_by, c.device_id, c.patch, coalesce(c.channel, 'app'));
  if d->>'decision' not in ('allow', 'confirm') then
    update public.device_commands set status = 'rejected', error_code = d->>'reason', done_at = now(), updated_at = now() where id = c.id;
    perform public.agir_log_security(p_household, c.created_by, 'command_revoked_at_claim', jsonb_build_object('command_id', c.id, 'reason', d->>'reason'));
    return public.agir_error('AUTHZ_DENIED', d->>'reason');
  end if;
  update public.device_commands set status = 'claimed', claimed_by = 'user:' || uid, claimed_at = now(), attempts = attempts + 1,
    done_at = now(), updated_at = now() where id = c.id;
  return jsonb_build_object('ok', true, 'command_id', c.id, 'device_id', c.device_id, 'patch', c.patch);
end $$;

create or replace function public.complete_device_command(p_household uuid, p_command_id bigint, p_ok boolean, p_error text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c record;
begin
  select * into c from public.device_commands x where x.id = p_command_id and x.household_id = p_household for update;
  if not found or c.claimed_by is distinct from 'user:' || uid or c.status <> 'claimed' then return public.agir_error('NOT_CLAIMED', 'not_your_command'); end if;
  update public.device_commands set status = case when p_ok then 'succeeded' else 'failed' end, error_code = left(p_error, 80), updated_at = now() where id = c.id;
  if not p_ok then
    update public.device_state set last_error = left(coalesce(p_error, 'failed'), 80) where household_id = p_household and device_id = c.device_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------
-- 5. Hub RPCs (service_role only; called by the agir-hub edge function after it has resolved the
--    hub token to exactly one household)
-- ---------------------------------------------------------------------------------------------------

create or replace function public.hub_claim_commands(p_household uuid, p_runner text, p_max int default 50)
returns table (id bigint, device_id text, patch jsonb, op text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare c record; d jsonb;
begin
  update public.device_commands x set status = 'expired', done_at = now(), updated_at = now()
    where x.household_id = p_household and x.status = 'queued' and x.expires_at is not null and x.expires_at <= now();
  for c in select * from public.device_commands x
      where x.household_id = p_household and x.status = 'queued' and x.authorized_at is not null
      order by x.created_at limit least(greatest(p_max, 1), 200) for update skip locked loop
    d := public.agir_authorize(p_household, c.created_by, c.device_id, c.patch, coalesce(c.channel, 'app'));
    if d->>'decision' not in ('allow', 'confirm') then
      update public.device_commands set status = 'rejected', error_code = d->>'reason', done_at = now(), updated_at = now() where public.device_commands.id = c.id;
      perform public.agir_log_security(p_household, c.created_by, 'command_revoked_at_claim', jsonb_build_object('command_id', c.id, 'reason', d->>'reason'));
      continue;
    end if;
    update public.device_commands set status = 'claimed', claimed_by = 'hub:' || left(coalesce(p_runner, ''), 40), claimed_at = now(),
      attempts = attempts + 1, done_at = now(), updated_at = now() where public.device_commands.id = c.id;
    id := c.id; device_id := c.device_id; patch := c.patch; op := c.op; expires_at := c.expires_at;
    return next;
  end loop;
end $$;

create or replace function public.hub_ack_commands(p_household uuid, p_results jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare r jsonb; n int := 0; dev text;
begin
  for r in select * from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) loop
    update public.device_commands set status = case when (r->>'ok')::boolean then 'succeeded' else 'failed' end,
        error_code = left(r->>'error', 80), updated_at = now()
      where household_id = p_household and id = (r->>'id')::bigint and status = 'claimed' and claimed_by like 'hub:%'
      returning device_id into dev;
    if found then
      n := n + 1;
      if not (r->>'ok')::boolean then
        update public.device_state set last_error = left(coalesce(r->>'error', 'failed'), 80) where household_id = p_household and device_id = dev;
      end if;
    end if;
  end loop;
  return n;
end $$;

-- Trusted device feedback: the only writer of confirmed state.
create or replace function public.hub_report_states(p_household uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    continue when jsonb_typeof(r->'state') <> 'object' or char_length(coalesce(r->>'device_id', '')) not between 1 and 40;
    insert into public.device_state as s (household_id, device_id, state, updated_at, client, source, confirmed, online, last_seen_at)
      values (p_household, r->>'device_id', r->'state', now(), 'hub', 'hub', true, coalesce((r->>'online')::boolean, true), now())
    on conflict (household_id, device_id) do update
      set state = excluded.state, updated_at = now(), client = 'hub', source = 'hub', confirmed = true,
          online = excluded.online, last_seen_at = now(),
          requested = case when s.requested is not null and excluded.state @> s.requested then null else s.requested end,
          last_error = case when s.requested is not null and excluded.state @> s.requested then null else s.last_error end;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Runner bookkeeping for the hub (claim / heartbeat / release). Merges ONLY runner keys atomically, so a heartbeat
-- can never write back a stale alarm mode or other settings it read earlier.
create or replace function public.hub_set_runner(p_household uuid, p_action text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d jsonb; patch jsonb; ms bigint := (extract(epoch from now()) * 1000)::bigint; nm text := left(coalesce(p_name, 'Agir Hub'), 40);
begin
  insert into public.household_state (household_id, data) values (p_household, '{}'::jsonb) on conflict (household_id) do nothing;
  select data into d from public.household_state where household_id = p_household for update;
  d := coalesce(d, '{}'::jsonb);
  patch := case p_action
    when 'claim' then jsonb_build_object('runner', 'hub', 'runnerName', nm, 'hubSeen', ms)
    when 'heartbeat' then case when d->>'runner' = 'hub' or d->>'runner' is null
      then jsonb_build_object('runner', 'hub', 'runnerName', nm, 'hubSeen', ms) else jsonb_build_object('hubSeen', ms) end
    when 'release' then case when d->>'runner' = 'hub'
      then jsonb_build_object('runner', null, 'runnerName', '', 'hubSeen', 0) else jsonb_build_object('hubSeen', 0) end
    else null end;
  if patch is null then return null; end if;
  update public.household_state set data = coalesce(data, '{}'::jsonb) || patch, updated_at = now(), client_id = 'hub'
    where household_id = p_household;
  return patch;
end $$;

-- Presence for the hub, with whether each person may disarm (used for arrive-home automations).
create or replace function public.hub_presence(p_household uuid)
returns table (user_id uuid, hemma boolean, at timestamptz, namn text, kan_larma boolean)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.hemma, p.updated_at, coalesce(nullif(m.display_name, ''), 'Någon'),
    (m.role = 'agare' or coalesce((m.perms->>'larm')::boolean, true)) and (m.expires_at is null or m.expires_at > now())
  from public.member_presence p join public.household_members m on m.household_id = p.household_id and m.user_id = p.user_id
  where p.household_id = p_household
$$;

-- ---------------------------------------------------------------------------------------------------
-- 6. Triggers
-- ---------------------------------------------------------------------------------------------------

create or replace function public.agir_after_household_state() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.data->'extra' is distinct from old.data->'extra' or new.data->'haMap' is distinct from old.data->'haMap' then
    perform public.agir_sync_devices(new.household_id);
  end if;
  return null;
end $$;
drop trigger if exists agir_after_household_state on public.household_state;
create trigger agir_after_household_state after insert or update on public.household_state
  for each row execute function public.agir_after_household_state();

-- Audit every membership change (role, permissions, expiry, join, leave).
create or replace function public.agir_audit_members() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.agir_log_security(new.household_id, auth.uid(), 'member_added', jsonb_build_object('member', new.user_id, 'role', new.role));
  elsif tg_op = 'DELETE' then
    perform public.agir_log_security(old.household_id, auth.uid(), 'member_removed', jsonb_build_object('member', old.user_id, 'role', old.role));
  elsif new.role is distinct from old.role or new.perms is distinct from old.perms or new.expires_at is distinct from old.expires_at then
    perform public.agir_log_security(new.household_id, auth.uid(), 'member_changed', jsonb_build_object('member', new.user_id,
      'role', jsonb_build_array(old.role, new.role), 'perms', jsonb_build_array(old.perms, new.perms), 'expires_at', jsonb_build_array(old.expires_at, new.expires_at)));
  end if;
  return null;
end $$;
drop trigger if exists agir_audit_members on public.household_members;
create trigger agir_audit_members after insert or update or delete on public.household_members
  for each row execute function public.agir_audit_members();

-- Device state only moves forward. A report of a real device that was observed earlier than the state already stored
-- (state.changedAt = Home Assistant's last_changed) is stale – delayed, duplicated or out of order – and never
-- overwrites the newer state. It applies to every writer (hub_report_states, report_device_state, the legacy hub path).
-- The requested state is cleared only when the device itself (hub or the runner phone) reports it.
create or replace function public.agir_device_state_order() returns trigger
language plpgsql security definer set search_path = '' as $$
declare nt numeric; ot numeric;
begin
  if new.state is distinct from old.state and new.source in ('hub', 'client') and old.source in ('hub', 'client')
     and jsonb_typeof(new.state->'changedAt') = 'number' and jsonb_typeof(old.state->'changedAt') = 'number' then
    nt := (new.state->>'changedAt')::numeric;
    ot := (old.state->>'changedAt')::numeric;
    -- A stored time more than five minutes in the future is not trusted as an ordering bound.
    if nt < ot and ot <= extract(epoch from now()) * 1000 + 300000 then
      new.state := old.state; new.updated_at := old.updated_at; new.confirmed := old.confirmed; new.source := old.source;
      new.client := old.client; new.online := old.online; new.requested := old.requested; new.last_error := old.last_error;
      return new;
    end if;
  end if;
  if new.requested is not null and new.state is distinct from old.state and new.source in ('hub', 'client') and new.state @> new.requested then
    new.requested := null;
    new.last_error := null;
  end if;
  return new;
end $$;
drop trigger if exists agir_device_state_order on public.device_state;
create trigger agir_device_state_order before update on public.device_state
  for each row execute function public.agir_device_state_order();

-- A command that failed, expired or was rejected will never happen: clear the requested state it set, so that no phone
-- keeps showing "locking…" for it, and record why.
create or replace function public.agir_command_finished() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('failed', 'expired', 'rejected') and old.status is distinct from new.status then
    update public.device_state set requested = null, last_error = left(coalesce(new.error_code, new.status), 80), updated_at = now()
      where household_id = new.household_id and device_id = new.device_id and last_command_id = new.id and requested is not null;
  end if;
  return null;
end $$;
drop trigger if exists agir_command_finished on public.device_commands;
create trigger agir_command_finished after update of status on public.device_commands
  for each row execute function public.agir_command_finished();
revoke all on function public.agir_device_state_order() from public, anon, authenticated;
revoke all on function public.agir_command_finished() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 7. Grants. Supabase grants EXECUTE on new functions to anon/authenticated by default: revoke first.
-- ---------------------------------------------------------------------------------------------------

do $$
declare f text;
begin
  foreach f in array array[
    'public.agir_log_security(uuid, uuid, text, jsonb)', 'public.agir_member(uuid, uuid)', 'public.agir_builtin_devices()',
    'public.agir_kind_from_entity(text)', 'public.agir_sync_devices(uuid)', 'public.agir_classify(text, text, text, jsonb)',
    'public.agir_valid_patch(jsonb)', 'public.agir_command_hash(text, text, jsonb)', 'public.agir_authorize(uuid, uuid, text, jsonb, text)',
    'public.agir_authorize_alarm(uuid, uuid, text, text)', 'public.agir_consume_confirmation(uuid, uuid, uuid, text, text, text, text)',
    'public.agir_error(text, text, jsonb)', 'public.agir_hub_active(uuid)', 'public.agir_after_household_state()', 'public.agir_audit_members()',
    'public.authorize_device_command(uuid, text, jsonb, text)', 'public.request_confirmation(uuid, text, jsonb, text)',
    'public.command_device(uuid, text, jsonb, text, text, uuid, text)', 'public.set_alarm_mode(uuid, text, text, text, uuid, text)',
    'public.report_device_state(uuid, jsonb, text)', 'public.claim_device_command(uuid, bigint)',
    'public.complete_device_command(uuid, bigint, boolean, text)',
    'public.hub_claim_commands(uuid, text, int)', 'public.hub_ack_commands(uuid, jsonb)', 'public.hub_report_states(uuid, jsonb)',
    'public.hub_presence(uuid)', 'public.hub_set_runner(uuid, text, text)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.authorize_device_command(uuid, text, jsonb, text)', 'public.request_confirmation(uuid, text, jsonb, text)',
    'public.command_device(uuid, text, jsonb, text, text, uuid, text)', 'public.set_alarm_mode(uuid, text, text, text, uuid, text)',
    'public.report_device_state(uuid, jsonb, text)', 'public.claim_device_command(uuid, bigint)',
    'public.complete_device_command(uuid, bigint, boolean, text)']
  loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'public.hub_claim_commands(uuid, text, int)', 'public.hub_ack_commands(uuid, jsonb)', 'public.hub_report_states(uuid, jsonb)',
    'public.hub_presence(uuid)', 'public.hub_set_runner(uuid, text, text)']
  loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------
-- 8. Backfill the registry for existing households (inserts only)
-- ---------------------------------------------------------------------------------------------------
do $$ declare h uuid; begin
  for h in select id from public.households loop perform public.agir_sync_devices(h); end loop;
end $$;
