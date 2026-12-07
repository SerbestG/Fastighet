-- =====================================================================================================
-- Agir Home 2.0 · Release 1 · Migration 2 of 2: SECURITY ENFORCEMENT
--
-- Status: PROPOSAL. Not applied to production. Requires explicit owner approval before `apply_migration`.
-- Order: apply ONLY after
--   1. 20261208100000_r1_security_foundation.sql is applied, and
--   2. the R1 client (command_device / set_alarm_mode / report_device_state) and the R1 agir-hub edge function
--      and hub are deployed. Older clients keep reading but their direct writes to device_commands /
--      device_state are refused, and protected household_state keys they send are ignored.
--
-- What it does (no data is deleted, no existing restriction is relaxed):
--   * device_commands: no direct INSERT/UPDATE/DELETE by clients (only via SECURITY DEFINER RPCs)
--   * device_state:    no direct INSERT/UPDATE/DELETE by clients (only via report_device_state / hub RPCs)
--   * household_state: guard trigger — the alarm can only change via set_alarm_mode; automations, schedules,
--                      buttons and scenes need an adult; home location, device list and HA map need the owner;
--                      runner/hub fields cannot be faked
--   * TRUNCATE revoked from anon/authenticated on every public table (TRUNCATE bypasses RLS)
--   * join_household: rate limited (10 wrong codes per 15 minutes per account) and logged
-- Rollback: supabase/rollback/20261208100100_r1_security_enforcement.down.sql
-- =====================================================================================================

-- 1. Device commands and device state: server functions only ------------------------------------------
drop policy if exists "medlemmar skickar kommandon" on public.device_commands;
drop policy if exists "medlemmar klarmarkerar" on public.device_commands;
revoke insert, update, delete on public.device_commands from anon, authenticated;

drop policy if exists "medlemmar sparar enheter" on public.device_state;
drop policy if exists "medlemmar ändrar enheter" on public.device_state;
revoke insert, update, delete on public.device_state from anon, authenticated;

-- 2. TRUNCATE is not subject to RLS: no client role should ever have it --------------------------------
do $$ declare t text; begin
  for t in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public' loop
    execute format('revoke truncate on %s from anon, authenticated', t);
  end loop;
end $$;
alter default privileges in schema public revoke truncate on tables from anon, authenticated;

-- 3. household_state guard -----------------------------------------------------------------------------
-- Which member may change which shared key. Keys not listed are ordinary preferences any member may change.
create or replace function public.agir_state_key_allowed(p_key text, p_role text, p_perms jsonb, p_hub boolean, p_old jsonb, p_new jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  return case
    when p_key in ('alarm', 'hubSeen') then false                                       -- set_alarm_mode / hub only
    when p_key in ('extra', 'haMap', 'place', 'hem') then p_role = 'agare'              -- device list, HA binding, home location
    when p_key in ('automations', 'schedules', 'buttons', 'customScenes', 'autoNarvaro', 'region', 'simulera')
      then p_role in ('agare', 'vuxen')
    when p_key in ('comfort', 'ecoSank') then p_role = 'agare' or coalesce((p_perms->>'varme')::boolean, true)
    when p_key in ('runner', 'runnerName', 'runnerRiktig', 'runnerSeen')
      then p_role in ('agare', 'vuxen') and not (p_hub and p_new->>'runner' is distinct from p_old->>'runner')
    else true
  end;
end $$;

-- Logs a blocked change for the calling member only (kind is fixed; the row records who sent it).
create or replace function public.agir_log_state_blocked(p_household uuid, p_keys text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_member(p_household) then return; end if;
  perform public.agir_log_security(p_household, auth.uid(), 'state_change_blocked', jsonb_build_object('keys', to_jsonb(p_keys[1:30])));
end $$;

-- SECURITY INVOKER on purpose: current_user must be the caller's role. Inside SECURITY DEFINER functions
-- (set_alarm_mode) and for the service role (agir-hub edge function) current_user is not a client role and the
-- guard does not apply. The caller's own membership row is readable through RLS ("se egen medlemsrad").
create or replace function public.agir_guard_household_state() returns trigger
language plpgsql set search_path = '' as $$
declare
  uid uuid := auth.uid(); m_role text; m_perms jsonb; old_d jsonb; new_d jsonb; k text; blocked text[] := '{}';
  hub boolean;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  select m.role, m.perms into m_role, m_perms from public.household_members m
    where m.household_id = new.household_id and m.user_id = uid and (m.expires_at is null or m.expires_at > now());
  if m_role is null then raise exception 'not a member' using errcode = '42501'; end if;
  old_d := case when tg_op = 'UPDATE' then coalesce(old.data, '{}'::jsonb) else '{}'::jsonb end;
  new_d := coalesce(new.data, '{}'::jsonb);
  if jsonb_typeof(new_d) <> 'object' then raise exception 'invalid data' using errcode = '22023'; end if;
  hub := old_d->>'runner' = 'hub' and coalesce((old_d->>'hubSeen')::bigint, 0) > (extract(epoch from now()) * 1000 - 600000);
  for k in select distinct x from (select jsonb_object_keys(old_d) x union select jsonb_object_keys(new_d)) keys loop
    if new_d->k is distinct from old_d->k and not public.agir_state_key_allowed(k, m_role, m_perms, hub, old_d, new_d) then
      blocked := blocked || k;
      new_d := case when old_d ? k then jsonb_set(new_d, array[k], old_d->k) else new_d - k end;
    end if;
  end loop;
  new.data := new_d;
  new.updated_by := uid;
  -- Log only real attempts: the first stage of an upsert (INSERT) sees no old row and would always differ.
  if tg_op = 'UPDATE' and array_length(blocked, 1) > 0 then
    perform public.agir_log_state_blocked(new.household_id, blocked);
  end if;
  return new;
end $$;
revoke all on function public.agir_state_key_allowed(text, text, jsonb, boolean, jsonb, jsonb) from public, anon;
grant execute on function public.agir_state_key_allowed(text, text, jsonb, boolean, jsonb, jsonb) to authenticated;
revoke all on function public.agir_log_state_blocked(uuid, text[]) from public, anon;
grant execute on function public.agir_log_state_blocked(uuid, text[]) to authenticated;
revoke all on function public.agir_guard_household_state() from public, anon, authenticated;

drop trigger if exists agir_guard_household_state on public.household_state;
create trigger agir_guard_household_state before insert or update on public.household_state
  for each row execute function public.agir_guard_household_state();

-- 4. Invite codes: rate limit and audit ----------------------------------------------------------------
-- A wrong code returns NULL instead of raising, so the failed attempt is recorded (an exception would roll
-- the record back). The R1 client treats NULL as "wrong code".
create or replace function public.join_household(p_code text, p_display_name text default '') returns uuid
language plpgsql security definer set search_path to '' as $$
declare hh uuid; utg timestamptz; uid uuid := auth.uid(); fails int;
begin
  if uid is null then raise exception 'Inte inloggad'; end if;
  select count(*) into fails from public.join_attempts where user_id = uid and not ok and at > now() - interval '15 minutes';
  if fails >= 10 then raise exception 'För många försök. Vänta en stund och försök igen.'; end if;
  select id into hh from public.households where invite_code = upper(trim(p_code));
  if hh is null then
    insert into public.join_attempts (user_id, ok) values (uid, false);
    return null;
  end if;
  insert into public.join_attempts (user_id, ok) values (uid, true);
  select expires_at into utg from public.household_members where household_id = hh and user_id = uid;
  if utg is not null and utg <= now() then raise exception 'Din gästtillgång har gått ut. Be ägaren förlänga den.'; end if;
  insert into public.household_members (household_id, user_id, role, display_name)
    values (hh, uid, 'vuxen', coalesce(trim(p_display_name), ''))
    on conflict (household_id, user_id) do nothing;
  return hh;
end $$;
revoke execute on function public.join_household(text, text) from public, anon;
grant execute on function public.join_household(text, text) to authenticated;
