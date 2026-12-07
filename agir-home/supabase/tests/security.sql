-- =====================================================================================================
-- Agir Home R1 · security tests at the database boundary
--
-- Runs against a LOCAL database built from: baseline/00_supabase_stubs.sql, baseline/01_production_*.sql and the
-- R1 migrations (see tests/run-security-tests.sh). Never run against Supabase.
--
-- Every call is made the way PostgREST makes it: `SET LOCAL ROLE authenticated` (or service_role) with
-- request.jwt.claims carrying the user id. Nothing here relies on the UI. A test passes only if the server/DB
-- itself refuses (or, for the regression section, allows) the operation.
-- =====================================================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;

drop schema if exists t cascade;
create schema t;
create table t.results (n serial, name text not null, ok boolean not null, detail jsonb);

-- Run one statement as a client role. The statement must return a single value (cast to jsonb).
-- Any error is returned as {"exception": sqlstate, "message": ...}.
create function t.q(p_role text, p_uid uuid, p_sql text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  begin
    perform set_config('request.jwt.claims', case when p_uid is null then '' else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
    execute format('set local role %I', p_role);
    execute p_sql into r;
    reset role;
  exception when others then
    r := jsonb_build_object('exception', sqlstate, 'message', sqlerrm);
  end;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
create function t.u(p_uid uuid, p_sql text) returns jsonb language sql as $$ select t.q('authenticated', p_uid, p_sql) $$;
create function t.hub(p_sql text) returns jsonb language sql as $$ select t.q('service_role', null, p_sql) $$;
create function t.cmd(p_uid uuid, p_hh uuid, p_dev text, p_patch jsonb, p_idem text default null, p_ch text default 'app', p_conf uuid default null)
returns jsonb language sql as $$
  select t.u(p_uid, format('select public.command_device(%L::uuid, %L, %L::jsonb, %L, %L, %L::uuid, %L)', p_hh, p_dev, p_patch, p_idem, p_ch, p_conf, 'test'))
$$;
create function t.conf(p_uid uuid, p_hh uuid, p_dev text, p_patch jsonb, p_ch text default 'app') returns jsonb language sql as $$
  select t.u(p_uid, format('select public.request_confirmation(%L::uuid, %L, %L::jsonb, %L)', p_hh, p_dev, p_patch, p_ch))
$$;
create function t.alarm(p_uid uuid, p_hh uuid, p_mode text, p_idem text default null, p_ch text default 'app', p_conf uuid default null)
returns jsonb language sql as $$
  select t.u(p_uid, format('select public.set_alarm_mode(%L::uuid, %L, %L, %L, %L::uuid, %L)', p_hh, p_mode, p_idem, p_ch, p_conf, 'test'))
$$;
create function t.ok(p_name text, p_cond boolean, p_detail jsonb default null) returns void language sql as $$
  insert into t.results (name, ok, detail) values (p_name, coalesce(p_cond, false), p_detail)
$$;
create function t.denied(r jsonb) returns boolean language sql immutable as $$
  select r ? 'exception' or (r->>'ok')::boolean is false
$$;
create function t.alarm_of(p_hh uuid) returns text language sql as $$
  select coalesce(data->>'alarm', 'off') from public.household_state where household_id = p_hh
$$;

-- ---------------------------------------------------------------------------------------------------
-- Fixture (as the database owner)
--   H1 'Testvägen' : O owner · A adult (all perms) · N adult (lock yes, alarm no) · G guest (light only)
--                    X guest whose access has expired · E adult (expires during the test)
--   H2 'Annanstans': Z owner
--   Real devices in H1 (HA-mapped): k1 → lock.front_door, l1 → light.kitchen. Everything else is demo.
--   The alarm starts fully armed.
-- ---------------------------------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'o@test'), ('22222222-2222-2222-2222-222222222222', 'a@test'),
  ('33333333-3333-3333-3333-333333333333', 'g@test'), ('44444444-4444-4444-4444-444444444444', 'x@test'),
  ('55555555-5555-5555-5555-555555555555', 'z@test'), ('66666666-6666-6666-6666-666666666666', 'e@test'),
  ('77777777-7777-7777-7777-777777777777', 'n@test');
insert into public.households (id, name, invite_code, created_by) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Testvägen', 'AAA111', '11111111-1111-1111-1111-111111111111'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Annanstans', 'BBB222', '55555555-5555-5555-5555-555555555555');
insert into public.household_members (household_id, user_id, role, display_name, perms, expires_at) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'agare', 'Olle', default, null),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '22222222-2222-2222-2222-222222222222', 'vuxen', 'Anna', default, null),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '33333333-3333-3333-3333-333333333333', 'gast', 'Gäst',
     '{"ljus":true,"varme":false,"las":false,"larm":false,"kamera":false,"ladd":false}', now() + interval '7 days'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '44444444-4444-4444-4444-444444444444', 'gast', 'Gammal gäst', default, now() - interval '1 day'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '66666666-6666-6666-6666-666666666666', 'vuxen', 'Erik', default, null),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '77777777-7777-7777-7777-777777777777', 'vuxen', 'Nora',
     '{"ljus":true,"varme":true,"las":true,"larm":false,"kamera":true,"ladd":true}', null),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '55555555-5555-5555-5555-555555555555', 'agare', 'Zelda', default, null);
insert into public.household_state (household_id, data) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"alarm":"full","autoNarvaro":true,"automations":[{"id":"a1","namn":"Kväll"}],"haMap":{"k1":"lock.front_door","l1":"light.kitchen","h1":"climate.living"},"local":{"x":1}}'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"alarm":"off"}');

-- Sanity: the registry was built by the trigger, with HA bindings.
select t.ok('fixture: device registry synced from built-ins and haMap',
  (select count(*) from public.devices where household_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') = 21
  and (select ha_entity from public.devices where household_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and device_id = 'k1') = 'lock.front_door');

-- =====================================================================================================
-- 1. Guest attempting to unlock a door
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; G uuid := '33333333-3333-3333-3333-333333333333'; r jsonb;
begin
  r := t.cmd(G, H, 'k1', '{"on":false}');
  perform t.ok('1.1 guest unlock via command_device is denied (no_permission)', r->>'error' = 'AUTHZ_DENIED' and r->>'reason' = 'no_permission', r);
  r := t.conf(G, H, 'k1', '{"on":false}');
  perform t.ok('1.2 guest cannot even obtain an unlock confirmation', r->>'error' = 'AUTHZ_DENIED', r);
  r := t.u(G, format($q$with x as (insert into public.device_commands (household_id, device_id, patch, created_by) values (%L, 'k1', '{"on":false}', %L) returning 1) select to_jsonb(count(*)) from x$q$, H, G));
  perform t.ok('1.3 guest direct INSERT into device_commands is refused by the DB', r ? 'exception', r);
  r := t.u(G, format($q$with x as (update public.device_commands set patch = '{"on":false}' where household_id = %L returning 1) select to_jsonb(count(*)) from x$q$, H));
  perform t.ok('1.4 guest cannot rewrite an existing command', r ? 'exception' or r = '0'::jsonb, r);
  r := t.cmd(G, H, 'k1', '{"on":false}', null, 'ai');
  perform t.ok('1.5 guest unlock through Agir (channel ai) is denied', r->>'error' = 'AUTHZ_DENIED', r);
  -- Remap attack: guest points the "light" l2 at the real lock entity.
  r := t.u(G, format($q$with x as (update public.household_state set data = jsonb_set(data, '{haMap,l2}', '"lock.front_door"') where household_id = %L returning data) select data->'haMap' from x$q$, H));
  perform t.ok('1.6 guest cannot remap a light to the lock entity (haMap is owner-only)', not (r ? 'l2'), r);
  perform t.ok('1.7 no command exists for k1 from the guest that is not rejected',
    not exists (select 1 from public.device_commands where household_id = H and created_by = G and device_id = 'k1' and status <> 'rejected'));
end $$;

-- =====================================================================================================
-- 2. Guest attempting to disarm an alarm
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; G uuid := '33333333-3333-3333-3333-333333333333'; r jsonb;
begin
  r := t.alarm(G, H, 'off');
  perform t.ok('2.1 guest disarm via set_alarm_mode is denied', r->>'error' = 'AUTHZ_DENIED', r);
  r := t.u(G, format($q$with x as (update public.household_state set data = data || '{"alarm":"off"}' where household_id = %L returning data) select data->'alarm' from x$q$, H));
  perform t.ok('2.2 guest writing alarm:off into household_state is ignored by the guard', t.alarm_of(H) = 'full', r);
  r := t.u(G, format($q$select public.agir_authorize_alarm(%L, %L, 'off', 'presence')$q$, H, G));
  perform t.ok('2.3 guest cannot call the internal alarm decision function', r ? 'exception', r);
  perform t.u(G, format($q$with x as (insert into public.member_presence (household_id, user_id, hemma, source) values (%L, %L, true, 'hub') on conflict (household_id, user_id) do update set hemma = true, updated_at = now() returning 1) select to_jsonb(count(*)) from x$q$, H, G));
  r := t.alarm(G, H, 'off', null, 'presence');
  perform t.ok('2.4 guest "arriving home" cannot disarm through the presence channel', r->>'error' = 'AUTHZ_DENIED' and t.alarm_of(H) = 'full', r);
  r := t.conf(G, H, 'alarm', '{"mode":"off"}');
  perform t.ok('2.5 guest cannot obtain a disarm confirmation', r->>'error' = 'AUTHZ_DENIED', r);
  r := t.alarm(G, H, 'perimeter');
  perform t.ok('2.6 guest without larm cannot change the alarm mode at all', r->>'error' = 'AUTHZ_DENIED' and t.alarm_of(H) = 'full', r);
  perform t.ok('2.7 alarm is still fully armed after all guest attempts', t.alarm_of(H) = 'full');
end $$;

-- =====================================================================================================
-- 3. Unauthorized automation modification
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; G uuid := '33333333-3333-3333-3333-333333333333';
  A uuid := '22222222-2222-2222-2222-222222222222'; r jsonb; before jsonb;
begin
  select data->'automations' into before from public.household_state where household_id = H;
  r := t.u(G, format($q$with x as (update public.household_state set data = jsonb_set(data, '{automations}', '[{"id":"evil","namn":"Lås upp kl 03"}]') where household_id = %L returning data) select data->'automations' from x$q$, H));
  perform t.ok('3.1 guest UPDATE of automations is reverted', (select data->'automations' from public.household_state where household_id = H) = before, r);
  r := t.u(G, format($q$with x as (insert into public.household_state (household_id, data) values (%L, '{"automations":[],"schedules":[{"x":1}],"buttons":[{"x":1}],"customScenes":[{"x":1}]}') on conflict (household_id) do update set data = excluded.data returning data) select data from x$q$, H));
  perform t.ok('3.2 guest UPSERT (how the app saves) cannot replace automations/schedules/buttons/scenes',
    (select data->'automations' from public.household_state where household_id = H) = before
    and not ((select data from public.household_state where household_id = H) ? 'schedules'), r);
  perform t.ok('3.3 the blocked change is in the security log',
    exists (select 1 from public.security_events where household_id = H and user_id = G and kind = 'state_change_blocked'));
  r := t.u(G, format($q$with x as (update public.household_state set data = jsonb_set(data, '{autoNarvaro}', 'true') || '{"place":{"lat":1,"lon":1}}' where household_id = %L returning data) select data from x$q$, H));
  perform t.ok('3.4 guest cannot move the home location (used for arrive-home disarm)', not ((select data from public.household_state where household_id = H) ? 'place'), r);
  r := t.u(A, format($q$with x as (update public.household_state set data = jsonb_set(data, '{haMap,l2}', '"lock.front_door"') where household_id = %L returning data) select data->'haMap' from x$q$, H));
  perform t.ok('3.5 adult cannot remap devices to Home Assistant entities (owner-only)', not ((select data->'haMap' from public.household_state where household_id = H) ? 'l2'), r);
  r := t.u(G, format($q$with x as (update public.household_state set data = jsonb_set(data, '{hubSeen}', to_jsonb((extract(epoch from now()) * 1000)::bigint)) || '{"runner":"hub"}' where household_id = %L returning data) select data from x$q$, H));
  perform t.ok('3.6 a client cannot fake a hub heartbeat', not ((select data from public.household_state where household_id = H) ? 'hubSeen'), r);
end $$;

-- =====================================================================================================
-- 4. Unauthorized device-state manipulation
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; G uuid := '33333333-3333-3333-3333-333333333333';
  A uuid := '22222222-2222-2222-2222-222222222222'; O uuid := '11111111-1111-1111-1111-111111111111'; r jsonb;
begin
  r := t.u(G, format($q$with x as (insert into public.device_state (household_id, device_id, state) values (%L, 'k1', '{"on":false}') returning 1) select to_jsonb(count(*)) from x$q$, H));
  perform t.ok('4.1 guest direct INSERT into device_state is refused', r ? 'exception', r);
  r := t.u(G, format($q$with x as (update public.device_state set state = '{"on":false}', confirmed = true where household_id = %L returning 1) select to_jsonb(count(*)) from x$q$, H));
  perform t.ok('4.2 guest direct UPDATE of device_state is refused', r ? 'exception', r);
  r := t.u(G, format($q$select public.report_device_state(%L, '[{"device_id":"k1","state":{"on":false}}]')$q$, H));
  perform t.ok('4.3 guest reporting the real lock as unlocked is rejected (not_trusted)', r->'rejected'->0->>'reason' = 'not_trusted' and (r->>'accepted')::int = 0, r);
  r := t.u('77777777-7777-7777-7777-777777777777', format($q$select public.report_device_state(%L, '[{"device_id":"h1","state":{"on":true}}]')$q$, H));
  perform t.ok('4.4a adult runner phone may report a real device it can control (unconfirmed)', (r->>'accepted')::int = 1
    and (select not confirmed and source = 'client' from public.device_state where household_id = H and device_id = 'h1'), r);
  update public.household_state set data = data || jsonb_build_object('runner', 'hub', 'hubSeen', (extract(epoch from now()) * 1000)::bigint) where household_id = H;
  r := t.u(A, format($q$select public.report_device_state(%L, '[{"device_id":"k1","state":{"on":false}}]')$q$, H));
  perform t.ok('4.4b while the hub is active, no phone may report real devices', r->'rejected'->0->>'reason' = 'not_trusted', r);
  update public.household_state set data = data - 'runner' - 'hubSeen' where household_id = H;
  r := t.u(G, format($q$select public.report_device_state(%L, '[{"device_id":"h2","state":{"on":true,"value":28}}]')$q$, H));
  perform t.ok('4.5 guest without varme cannot change a (demo) radiator via state reports', r->'rejected'->0->>'reason' = 'no_permission', r);
  r := t.u(G, format($q$select public.report_device_state(%L, '[{"device_id":"alarm","state":{"mode":"off"}}]')$q$, H));
  perform t.ok('4.6 alarm state cannot be reported', r->'rejected'->0->>'reason' = 'use_set_alarm_mode' and t.alarm_of(H) = 'full', r);
  r := t.u(O, format($q$select public.report_device_state(%L, '[{"device_id":"k1","state":{"on":true}}]')$q$, H));
  perform t.ok('4.7 owner phone report is stored but NOT confirmed',
    (r->>'accepted')::int = 1 and (select not confirmed and source = 'client' from public.device_state where household_id = H and device_id = 'k1'), r);
  r := t.u(O, format($q$select public.report_device_state(%L, '[{"device_id":"nope","state":{"on":true}}]')$q$, H));
  perform t.ok('4.8 unknown device ids are rejected', r->'rejected'->0->>'reason' = 'device_not_found', r);
  perform t.ok('4.9 no client-written row is ever confirmed', not exists (select 1 from public.device_state where confirmed and source <> 'hub'));
end $$;

-- =====================================================================================================
-- 5. Direct API authorization bypass
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; G uuid := '33333333-3333-3333-3333-333333333333';
  O uuid := '11111111-1111-1111-1111-111111111111'; r jsonb;
begin
  r := t.u(G, format($q$select to_jsonb(count(*)) from public.hub_claim_commands(%L, 'x', 50)$q$, H));
  perform t.ok('5.1 a client cannot call hub_claim_commands', r ? 'exception', r);
  r := t.u(G, format($q$select to_jsonb(public.hub_report_states(%L, '[{"device_id":"k1","state":{"on":false}}]'))$q$, H));
  perform t.ok('5.2 a client cannot call hub_report_states (cannot write confirmed state)', r ? 'exception', r);
  r := t.u(G, format($q$select public.agir_authorize(%L, %L, 'k1', '{"on":false}', 'app')$q$, H, O));
  perform t.ok('5.3 a client cannot evaluate authorization as another user', r ? 'exception', r);
  r := t.u(G, format($q$select to_jsonb(x::text) from public.agir_log_security(%L, null, 'x', '{}') x$q$, H));
  perform t.ok('5.4 a client cannot write the security log directly', r ? 'exception', r);
  r := t.u(G, $q$select to_jsonb(count(*)) from public.command_confirmations$q$);
  perform t.ok('5.5 confirmations are not readable by clients', r ? 'exception', r);
  r := t.u(G, format($q$with x as (insert into public.command_confirmations (household_id, user_id, device_id, op, command_hash, channel, expires_at) values (%L, %L, 'k1', 'unlock', 'x', 'app', now() + interval '1 hour') returning 1) select to_jsonb(count(*)) from x$q$, H, G));
  perform t.ok('5.6 a client cannot mint its own confirmation', r ? 'exception', r);
  r := t.u(G, format($q$with x as (insert into public.devices (household_id, device_id, kind) values (%L, 'evil', 'light') returning 1) select to_jsonb(count(*)) from x$q$, H));
  perform t.ok('5.7 a client cannot write the device registry', r ? 'exception', r);
  r := t.u(G, format($q$with x as (update public.devices set kind = 'light' where household_id = %L and device_id = 'k1' returning 1) select to_jsonb(count(*)) from x$q$, H));
  perform t.ok('5.8 a client cannot reclassify the lock as a light', r ? 'exception', r);
  r := t.u(G, 'truncate public.device_history');
  perform t.ok('5.9 TRUNCATE is not available to clients', r ? 'exception', r);
  r := t.u(G, format($q$select to_jsonb(x::text) from public.set_member(%L, %L, 'agare', '{}'::jsonb, null) x$q$, H, G));
  perform t.ok('5.10 a guest cannot promote themself', r ? 'exception', r);
  r := t.u(G, format($q$with x as (update public.household_members set role = 'agare', perms = '{"las":true,"larm":true}' where household_id = %L and user_id = %L returning 1) select to_jsonb(count(*)) from x$q$, H, G));
  perform t.ok('5.11 a guest cannot edit their own role/perms row', r ? 'exception', r);
  r := t.q('anon', null, format($q$select public.command_device(%L, 'l2', '{"on":true}')$q$, H));
  perform t.ok('5.12 anonymous callers cannot command devices', r ? 'exception', r);
  r := t.cmd(G, H, 'l2', '{"on":true,"value":50,"evil":"x"}');
  perform t.ok('5.13 commands with unknown fields are rejected', r->>'error' = 'VALIDATION', r);
  r := t.u(G, format($q$select to_jsonb(count(*)) from public.security_events where household_id = %L$q$, H));
  perform t.ok('5.14 the security log is not visible to a guest', r = '0'::jsonb, r);
  perform t.ok('5.15 security events exist for the denied attempts (owner can review)',
    (select count(*) from public.security_events where household_id = H and user_id = G and kind in ('command_denied', 'alarm_denied', 'confirmation_denied')) >= 3);
end $$;

-- =====================================================================================================
-- 6. Expired household membership
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; X uuid := '44444444-4444-4444-4444-444444444444';
  E uuid := '66666666-6666-6666-6666-666666666666'; O uuid := '11111111-1111-1111-1111-111111111111'; r jsonb; cid bigint;
begin
  r := t.cmd(X, H, 'l2', '{"on":true}');
  perform t.ok('6.1 expired guest cannot command even a lamp', r->>'error' = 'AUTHZ_DENIED' and r->>'reason' = 'not_member', r);
  r := t.alarm(X, H, 'off');
  perform t.ok('6.2 expired guest cannot change the alarm', r->>'error' = 'AUTHZ_DENIED', r);
  r := t.u(X, format($q$select to_jsonb(count(*)) from public.device_state where household_id = %L$q$, H));
  perform t.ok('6.3 expired guest cannot read device state', r = '0'::jsonb, r);
  r := t.u(X, format($q$with x as (update public.household_state set data = data || '{"alarm":"off"}' where household_id = %L returning 1) select to_jsonb(count(*)) from x$q$, H));
  perform t.ok('6.4 expired guest cannot write household settings', (r ? 'exception' or r = '0'::jsonb) and t.alarm_of(H) = 'full', r);
  r := t.conf(X, H, 'k1', '{"on":false}');
  perform t.ok('6.5 expired guest cannot obtain confirmations', r->>'error' = 'AUTHZ_DENIED', r);
  -- A command queued while still a member is re-authorized when the hub picks it up.
  r := t.cmd(E, H, 'l1', '{"on":true}', 'idem-expire-01');
  cid := (r->>'command_id')::bigint;
  update public.household_members set expires_at = now() - interval '1 minute' where household_id = H and user_id = E;
  r := t.hub(format($q$select coalesce(jsonb_agg(id), '[]') from public.hub_claim_commands(%L, 'hub-1', 50)$q$, H));
  perform t.ok('6.6 command from a member who expired before execution is not handed to the hub',
    not (r @> to_jsonb(cid)) and (select status = 'rejected' and error_code = 'not_member' from public.device_commands where id = cid), r);
end $$;

-- =====================================================================================================
-- 7. Unauthorized hub commands
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; H2 uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  G uuid := '33333333-3333-3333-3333-333333333333'; A uuid := '22222222-2222-2222-2222-222222222222'; r jsonb; legacy bigint; c1 bigint;
begin
  -- A pre-R1 row (inserted directly, never authorized) must never reach the hub.
  insert into public.device_commands (household_id, device_id, patch, created_by) values (H, 'k1', '{"on":false}', G) returning id into legacy;
  r := t.hub(format($q$select coalesce(jsonb_agg(id), '[]') from public.hub_claim_commands(%L, 'hub-1', 50)$q$, H));
  perform t.ok('7.1 the hub never receives unauthorized (legacy/direct) command rows', not (r @> to_jsonb(legacy)), r);
  r := t.cmd(A, H, 'l1', '{"on":true}', 'idem-hub-0001');
  c1 := (r->>'command_id')::bigint;
  r := t.hub(format($q$select coalesce(jsonb_agg(id), '[]') from public.hub_claim_commands(%L, 'hub-2', 50)$q$, H2));
  perform t.ok('7.2 a hub for another household cannot claim this household''s commands', not (r @> to_jsonb(c1)), r);
  r := t.hub(format($q$select coalesce(jsonb_agg(id), '[]') from public.hub_claim_commands(%L, 'hub-1', 50)$q$, H));
  perform t.ok('7.3 the right hub claims the authorized command exactly once', r @> to_jsonb(c1), r);
  r := t.hub(format($q$select coalesce(jsonb_agg(id), '[]') from public.hub_claim_commands(%L, 'hub-1', 50)$q$, H));
  perform t.ok('7.4 a second claim does not hand out the same command again', not (r @> to_jsonb(c1)), r);
  r := t.u(A, format($q$select to_jsonb(public.hub_ack_commands(%L, '[{"id":%s,"ok":true}]'))$q$, H, c1));
  perform t.ok('7.5 a client cannot acknowledge hub commands', r ? 'exception', r);
  r := t.u(A, format($q$select public.claim_device_command(%L, %s)$q$, H, c1));
  perform t.ok('7.6 a phone cannot steal a command the hub already claimed', r->>'error' = 'NOT_CLAIMABLE', r);
  r := t.u(G, format($q$select public.claim_device_command(%L, %s)$q$, H, legacy));
  perform t.ok('7.7 a guest cannot act as a runner', r->>'error' = 'AUTHZ_DENIED', r);
  r := t.hub(format($q$select to_jsonb(public.hub_ack_commands(%L, '[{"id":%s,"ok":true}]'))$q$, H2, c1));
  perform t.ok('7.8 a hub cannot acknowledge another household''s command', r = '0'::jsonb, r);
  r := t.u(A, format($q$select public.hub_set_runner(%L, 'claim', 'fake')$q$, H));
  perform t.ok('7.9 a client cannot pose as the hub (runner bookkeeping is hub-only)', r ? 'exception', r);
  update public.household_state set data = data || '{"alarm":"full"}' where household_id = H;
  r := t.hub(format($q$select public.hub_set_runner(%L, 'heartbeat', 'Hub')$q$, H));
  perform t.ok('7.10 a hub heartbeat changes only runner fields (never the alarm)', t.alarm_of(H) = 'full' and r ? 'hubSeen', r);
  update public.household_state set data = data - 'runner' - 'hubSeen' - 'runnerName' where household_id = H;
end $$;

-- =====================================================================================================
-- 8. Unauthorized AI commands (Agir), Wall and voice
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; A uuid := '22222222-2222-2222-2222-222222222222';
  G uuid := '33333333-3333-3333-3333-333333333333'; r jsonb; c jsonb;
begin
  r := t.cmd(A, H, 'k1', '{"on":false}', null, 'ai');
  perform t.ok('8.1 Agir unlock without a server confirmation is refused', r->>'error' = 'CONFIRMATION_REQUIRED', r);
  c := t.conf(A, H, 'k1', '{"on":false}', 'app');
  r := t.cmd(A, H, 'k1', '{"on":false}', null, 'ai', (c->>'confirmation_id')::uuid);
  perform t.ok('8.2 a confirmation issued for the app channel cannot be used by Agir', r->>'error' = 'CONFIRMATION_INVALID', r);
  r := t.cmd(A, H, 'k1', '{"on":false}', null, 'wall');
  perform t.ok('8.3 unlock from the wall panel is denied', r->>'reason' = 'channel_not_allowed', r);
  r := t.conf(A, H, 'k1', '{"on":false}', 'voice');
  perform t.ok('8.4 voice cannot obtain an unlock confirmation', r->>'error' = 'AUTHZ_DENIED' and r->>'reason' = 'channel_not_allowed', r);
  r := t.alarm(A, H, 'off', null, 'wall');
  perform t.ok('8.5 disarm from the wall panel is denied', r->>'reason' = 'channel_not_allowed' and t.alarm_of(H) = 'full', r);
  r := t.cmd(A, H, 'k1', '{"on":false}', null, 'automation');
  perform t.ok('8.6 an automation can never unlock', r->>'reason' = 'automation_not_allowed', r);
  r := t.alarm(A, H, 'off', null, 'automation');
  perform t.ok('8.7 an automation can never disarm', r->>'reason' = 'automation_not_allowed' and t.alarm_of(H) = 'full', r);
  r := t.cmd(G, H, 'h2', '{"value":28}', null, 'ai');
  perform t.ok('8.8 Agir acting for a guest has only the guest''s permissions (no heat)', r->>'reason' = 'no_permission', r);
  r := t.cmd(A, H, 'k1', '{"on":false}', null, 'telepathy');
  perform t.ok('8.9 unknown channels are rejected', r->>'reason' = 'invalid_channel', r);
  -- The legitimate AI path: confirmation requested on the ai channel, then used on the ai channel.
  c := t.conf(A, H, 'k1', '{"on":false}', 'ai');
  r := t.cmd(A, H, 'k1', '{"on":false}', 'idem-ai-000001', 'ai', (c->>'confirmation_id')::uuid);
  perform t.ok('8.10 Agir unlock WITH a matching ai-channel confirmation is accepted (queued for the hub)', (r->>'ok')::boolean and r->>'status' = 'queued', r);
end $$;

-- =====================================================================================================
-- 9. Replayed sensitive commands
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; O uuid := '11111111-1111-1111-1111-111111111111';
  A uuid := '22222222-2222-2222-2222-222222222222'; r jsonb; r2 jsonb; c jsonb; n0 int; n1 int;
begin
  c := t.conf(O, H, 'k1', '{"on":false}');
  r := t.cmd(O, H, 'k1', '{"on":false}', 'idem-replay-01', 'app', (c->>'confirmation_id')::uuid);
  perform t.ok('9.1 owner unlock with a fresh confirmation is accepted', (r->>'ok')::boolean, r);
  r2 := t.cmd(O, H, 'k1', '{"on":false}', 'idem-replay-02', 'app', (c->>'confirmation_id')::uuid);
  perform t.ok('9.2 the same confirmation cannot be used twice', r2->>'error' = 'CONFIRMATION_INVALID', r2);
  select count(*) into n0 from public.device_commands where household_id = H;
  r2 := t.cmd(O, H, 'k1', '{"on":false}', 'idem-replay-01', 'app', (c->>'confirmation_id')::uuid);
  select count(*) into n1 from public.device_commands where household_id = H;
  perform t.ok('9.3 a replayed request (same idempotency key) returns the original command and creates nothing',
    (r2->>'replayed')::boolean and r2->>'command_id' = r->>'command_id' and n0 = n1, r2);
  c := t.conf(O, H, 'k1', '{"on":false}');
  r := t.cmd(A, H, 'k1', '{"on":false}', null, 'app', (c->>'confirmation_id')::uuid);
  perform t.ok('9.4 another member cannot use the owner''s confirmation', r->>'error' = 'CONFIRMATION_INVALID', r);
  update public.command_confirmations set expires_at = now() - interval '1 second' where id = (c->>'confirmation_id')::uuid;
  r := t.cmd(O, H, 'k1', '{"on":false}', null, 'app', (c->>'confirmation_id')::uuid);
  perform t.ok('9.5 an expired confirmation (older than 60 s) is refused', r->>'error' = 'CONFIRMATION_INVALID', r);
  c := t.conf(O, H, 'alarm', '{"mode":"off"}');
  r := t.cmd(O, H, 'k1', '{"on":false}', null, 'app', (c->>'confirmation_id')::uuid);
  perform t.ok('9.6 a disarm confirmation cannot unlock the door', r->>'error' = 'CONFIRMATION_INVALID', r);
  r := t.u(A, format($q$select public.command_device(%L, 'l2', '{"on":true}', 'idem-replay-01')$q$, H));
  perform t.ok('9.7 another user cannot reuse someone''s idempotency key to read or hijack a command', r->>'error' = 'CONFLICT', r);
  r := t.alarm(O, H, 'off', null, 'app', (c->>'confirmation_id')::uuid);
  perform t.ok('9.8 owner disarm with the matching confirmation works', (r->>'ok')::boolean and t.alarm_of(H) = 'off', r);
  r := t.alarm(O, H, 'full', 'idem-arm-0001');
  r := t.alarm(O, H, 'off', null, 'app', (c->>'confirmation_id')::uuid);
  perform t.ok('9.9 the used disarm confirmation cannot disarm again', r->>'error' = 'CONFIRMATION_INVALID' and t.alarm_of(H) = 'full', r);
  perform t.ok('9.10 confirmations are valid for at most 60 seconds', (select bool_and(expires_at - created_at <= interval '60 seconds') from public.command_confirmations));
  perform t.ok('9.11 the hub drops commands whose validity window has passed',
    (select count(*) = 0 from public.device_commands c2 where c2.status = 'claimed' and c2.claimed_at > c2.expires_at));
end $$;

-- =====================================================================================================
-- 10. Cross-household access attempts
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; Z uuid := '55555555-5555-5555-5555-555555555555'; r jsonb; any_cmd bigint;
begin
  r := t.cmd(Z, H, 'l2', '{"on":true}');
  perform t.ok('10.1 owner of another household cannot command devices here', r->>'reason' = 'not_member', r);
  r := t.alarm(Z, H, 'off');
  perform t.ok('10.2 ... nor change the alarm', r->>'reason' = 'not_member', r);
  r := t.conf(Z, H, 'k1', '{"on":false}');
  perform t.ok('10.3 ... nor obtain confirmations', r->>'error' = 'AUTHZ_DENIED', r);
  r := t.u(Z, format($q$select to_jsonb((select count(*) from public.device_state where household_id = %1$L) + (select count(*) from public.device_commands where household_id = %1$L) + (select count(*) from public.devices where household_id = %1$L) + (select count(*) from public.household_state where household_id = %1$L))$q$, H));
  perform t.ok('10.4 ... nor read state, commands, registry or settings', r = '0'::jsonb, r);
  r := t.u(Z, format($q$with x as (update public.household_state set data = '{}' where household_id = %L returning 1) select to_jsonb(count(*)) from x$q$, H));
  perform t.ok('10.5 ... nor overwrite settings', r = '0'::jsonb or r ? 'exception', r);
  select id into any_cmd from public.device_commands where household_id = H and status = 'queued' and authorized_at is not null limit 1;
  r := t.u(Z, format($q$select public.claim_device_command(%L, %s)$q$, H, coalesce(any_cmd, 0)));
  perform t.ok('10.6 ... nor claim commands as a runner', r->>'error' = 'AUTHZ_DENIED', r);
  r := t.u(Z, format($q$select public.claim_device_command(%L, %s)$q$, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', coalesce(any_cmd, 0)));
  perform t.ok('10.7 ... nor claim another household''s command through their own household id', r->>'error' = 'NOT_FOUND', r);
  r := t.u(Z, format($q$select public.report_device_state(%L, '[{"device_id":"l2","state":{"on":true}}]')$q$, H));
  perform t.ok('10.8 ... nor report device state here', r->>'error' = 'AUTHZ_DENIED', r);
end $$;

-- =====================================================================================================
-- 11. Legitimate workflows still work (regression)
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; O uuid := '11111111-1111-1111-1111-111111111111';
  A uuid := '22222222-2222-2222-2222-222222222222'; G uuid := '33333333-3333-3333-3333-333333333333';
  N uuid := '77777777-7777-7777-7777-777777777777'; Z uuid := '55555555-5555-5555-5555-555555555555';
  r jsonb; c jsonb; cid bigint; claimed jsonb; i int;
begin
  -- Lamps: guest with ljus.
  r := t.cmd(G, H, 'l2', '{"on":true,"value":60}');
  perform t.ok('11.1 guest turns on a (demo) lamp', (r->>'ok')::boolean and (r->>'simulated')::boolean
    and (select state->>'on' = 'true' and source = 'simulated' and not confirmed from public.device_state where household_id = H and device_id = 'l2'), r);
  r := t.cmd(G, H, 'l1', '{"on":true}');
  perform t.ok('11.2 guest turns on a real lamp: queued for the hub, state shows it as requested', r->>'status' = 'queued'
    and (select requested = '{"on":true}' from public.device_state where household_id = H and device_id = 'l1'), r);
  r := t.cmd(G, H, 'k1', '{"on":true}', null, 'app');
  perform t.ok('11.3 guest may LOCK the door (no permission needed, no confirmation)', r->>'status' = 'queued', r);
  r := t.cmd(G, H, 'k1', '{"on":true}', null, 'automation');
  perform t.ok('11.4 automations may lock', (r->>'ok')::boolean, r);
  r := t.u(G, format($q$select public.report_device_state(%L, '[{"device_id":"l2","state":{"on":false,"value":60}}]')$q$, H));
  perform t.ok('11.5 guest state report for a demo lamp it may control is accepted', (r->>'accepted')::int = 1, r);
  -- Alarm: adult arms without confirmation; adult with las but without larm cannot unlock while fully armed.
  r := t.alarm(A, H, 'full', 'idem-arm-0002');
  perform t.ok('11.6 adult arms the alarm without a confirmation', (r->>'ok')::boolean and t.alarm_of(H) = 'full', r);
  r := t.conf(N, H, 'k1', '{"on":false}');
  perform t.ok('11.7 member with lock but without alarm permission cannot unlock while fully armed', r->>'reason' = 'alarm_armed', r);
  -- Hub executes a confirmed unlock and reports the result.
  c := t.conf(A, H, 'k1', '{"on":false}');
  r := t.cmd(A, H, 'k1', '{"on":false}', 'idem-unlock-0A', 'app', (c->>'confirmation_id')::uuid);
  cid := (r->>'command_id')::bigint;
  perform t.ok('11.8 adult unlock with confirmation is accepted', r->>'status' = 'queued', r);
  claimed := t.hub(format($q$select coalesce(jsonb_agg(jsonb_build_object('id', id, 'device_id', device_id, 'patch', patch)), '[]') from public.hub_claim_commands(%L, 'hub-1', 50)$q$, H));
  perform t.ok('11.9 the hub receives the confirmed unlock', claimed @> jsonb_build_array(jsonb_build_object('id', cid, 'patch', '{"on":false}'::jsonb)), claimed);
  r := t.hub(format($q$select to_jsonb(public.hub_ack_commands(%L, '[{"id":%s,"ok":true}]'))$q$, H, cid));
  r := t.hub(format($q$select to_jsonb(public.hub_report_states(%L, '[{"device_id":"k1","state":{"on":false}}]'))$q$, H));
  perform t.ok('11.10 hub ack + feedback: command succeeded, state confirmed, request cleared',
    (select status = 'succeeded' from public.device_commands where id = cid)
    and (select confirmed and source = 'hub' and requested is null from public.device_state where household_id = H and device_id = 'k1'), r);
  -- Hub reports a failure.
  r := t.cmd(O, H, 'l1', '{"on":false}', 'idem-fail-0001');
  cid := (r->>'command_id')::bigint;
  perform t.hub(format($q$select to_jsonb(count(*)) from public.hub_claim_commands(%L, 'hub-1', 50)$q$, H));
  perform t.hub(format($q$select to_jsonb(public.hub_ack_commands(%L, '[{"id":%s,"ok":false,"error":"unavailable"}]'))$q$, H, cid));
  perform t.ok('11.11 failed commands are recorded as failed on the command and the device',
    (select status = 'failed' from public.device_commands where id = cid)
    and (select last_error = 'unavailable' from public.device_state where household_id = H and device_id = 'l1'));
  -- Owner disarms with confirmation; adult arrives home and the presence automation disarms.
  c := t.conf(O, H, 'alarm', '{"mode":"off"}');
  r := t.alarm(O, H, 'off', 'idem-disarm-01', 'app', (c->>'confirmation_id')::uuid);
  perform t.ok('11.12 owner disarms with a confirmation', (r->>'ok')::boolean and t.alarm_of(H) = 'off', r);
  perform t.alarm(O, H, 'full', 'idem-arm-0003');
  perform t.u(A, format($q$with x as (insert into public.member_presence (household_id, user_id, hemma) values (%L, %L, true) on conflict (household_id, user_id) do update set hemma = true, updated_at = now() returning 1) select to_jsonb(count(*)) from x$q$, H, A));
  r := t.alarm(A, H, 'off', 'idem-presence-1', 'presence');
  perform t.ok('11.13 adult with alarm permission arriving home disarms through presence', (r->>'ok')::boolean and t.alarm_of(H) = 'off', r);
  perform t.alarm(O, H, 'full', 'idem-arm-0004');
  -- Settings: adult edits automations, owner edits the device map, everyone keeps ordinary preferences.
  r := t.u(A, format($q$with x as (update public.household_state set data = jsonb_set(data, '{automations}', '[{"id":"a2","namn":"Morgon"}]') where household_id = %L returning data) select data->'automations' from x$q$, H));
  perform t.ok('11.14 adult edits automations', r = '[{"id":"a2","namn":"Morgon"}]'::jsonb, r);
  r := t.u(O, format($q$with x as (insert into public.household_state (household_id, data) values (%L, (select data from public.household_state where household_id = %L) || '{"alarm":"off","extra":[{"id":"x1","kind":"light"}]}') on conflict (household_id) do update set data = excluded.data returning data) select data from x$q$, H, H));
  perform t.ok('11.15 owner upsert saves the device list but the alarm in the blob is ignored',
    r->'extra'->0->>'id' = 'x1' and t.alarm_of(H) = 'full'
    and exists (select 1 from public.devices where household_id = H and device_id = 'x1' and kind = 'light'), r);
  r := t.u(G, format($q$with x as (update public.household_state set data = jsonb_set(data, '{local}', '{"x":2}') where household_id = %L returning data) select data->'local' from x$q$, H));
  perform t.ok('11.16 guest still saves ordinary preferences', r = '{"x":2}'::jsonb, r);
  -- Runner phone flow (no hub): owner phone claims and completes a queued command.
  r := t.cmd(G, H, 'l1', '{"on":true}', 'idem-runner-01');
  cid := (r->>'command_id')::bigint;
  r := t.u(O, format($q$select public.claim_device_command(%L, %s)$q$, H, cid));
  perform t.ok('11.17 owner phone claims a queued command', (r->>'ok')::boolean and r->'patch' = '{"on":true}'::jsonb, r);
  r := t.u(O, format($q$select public.complete_device_command(%L, %s, true)$q$, H, cid));
  perform t.ok('11.18 ... and completes it', (select status = 'succeeded' from public.device_commands where id = cid), r);
  -- Owner remaps a demo lamp to the lock entity: it is then treated as a lock, whatever its built-in kind.
  perform t.u(O, format($q$with x as (update public.household_state set data = jsonb_set(data, '{haMap,l3}', '"lock.back_door"') where household_id = %L returning 1) select to_jsonb(count(*)) from x$q$, H));
  r := t.cmd(G, H, 'l3', '{"on":false}');
  perform t.ok('11.19 a device bound to a lock.* entity is protected as a lock (guest cannot "turn it off")', r->>'reason' = 'no_permission', r);
  -- Owner reviews the security log; membership changes are audited.
  perform t.u(O, format($q$select to_jsonb(1) from (select public.set_member(%L, %L, 'gast', '{"ljus":true,"las":false,"larm":false}'::jsonb, now() + interval '2 days')) s$q$, H, N));
  r := t.u(O, format($q$select to_jsonb(count(*)) from public.security_events where household_id = %L$q$, H));
  perform t.ok('11.20 owner can read the security log', (r #>> '{}')::int > 0, r);
  perform t.ok('11.21 membership changes are audited', exists (select 1 from public.security_events where household_id = H and kind = 'member_changed' and detail->>'member' = N::text));
  -- Joining: wrong codes are counted and limited; the right code still works.
  r := t.u(Z, $q$select to_jsonb(public.join_household('ZZZZZZ', 'Z'))$q$);
  perform t.ok('11.22 a wrong invite code returns nothing and is recorded', r is null and exists (select 1 from public.join_attempts where user_id = Z and not ok), r);
  for i in 1..9 loop perform t.u(Z, $q$select to_jsonb(public.join_household('ZZZZZZ', 'Z'))$q$); end loop;
  r := t.u(Z, $q$select to_jsonb(public.join_household('AAA111', 'Z'))$q$);
  perform t.ok('11.23 after 10 wrong codes in 15 minutes even the right code is refused (brute force)', r ? 'exception', r);
  delete from public.join_attempts where user_id = Z;
  r := t.u(Z, $q$select to_jsonb(public.join_household('AAA111', 'Zelda'))$q$);
  perform t.ok('11.24 the right invite code works', r #>> '{}' = H::text, r);
  -- Rate limit.
  for i in 1..30 loop perform t.cmd(O, H, 'l2', jsonb_build_object('value', i)); end loop;
  r := t.cmd(O, H, 'l2', '{"value":99}');
  perform t.ok('11.25 command flooding is rate limited', r->>'error' = 'RATE_LIMITED', r);
end $$;

-- =====================================================================================================
-- 12. Lock state: ordering, duplicates, pending requests (release gate)
--     A lock's confirmed state comes only from the device (hub). Delayed, duplicated or out-of-order reports never
--     overwrite a newer state, and a request never looks like a state.
-- =====================================================================================================
do $$
declare H uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; A uuid := '22222222-2222-2222-2222-222222222222';
  N uuid := '77777777-7777-7777-7777-777777777777';
  r jsonb; st record; t0 bigint := (extract(epoch from now()) * 1000)::bigint; c1 bigint; c2 bigint;
begin
  update public.household_state set data = data || jsonb_build_object('runner', 'hub', 'hubSeen', t0) where household_id = H;
  perform t.hub(format($q$select to_jsonb(public.hub_report_states(%L, %L::jsonb))$q$, H,
    jsonb_build_array(jsonb_build_object('device_id', 'k1', 'state', jsonb_build_object('on', true, 'value', 0, 'changedAt', t0 - 1000)))));
  -- A delayed report from before (unlocked at t0 - 5000) arrives after the newer "locked" report.
  perform t.hub(format($q$select to_jsonb(public.hub_report_states(%L, %L::jsonb))$q$, H,
    jsonb_build_array(jsonb_build_object('device_id', 'k1', 'state', jsonb_build_object('on', false, 'value', 0, 'changedAt', t0 - 5000)))));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.1 a delayed (older) hub report cannot overwrite a newer confirmed lock state', st.state->>'on' = 'true' and st.confirmed and st.source = 'hub', to_jsonb(st.state));
  -- The same report twice (duplicate delivery) changes nothing.
  perform t.hub(format($q$select to_jsonb(public.hub_report_states(%L, %L::jsonb))$q$, H,
    jsonb_build_array(jsonb_build_object('device_id', 'k1', 'state', jsonb_build_object('on', true, 'value', 0, 'changedAt', t0 - 1000)))));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.2 a duplicated hub report is harmless (same confirmed state)', st.state->>'on' = 'true' and (st.state->>'changedAt')::bigint = t0 - 1000, to_jsonb(st.state));
  -- A command only sets the requested state; the confirmed state is untouched until the device reports.
  r := t.cmd(A, H, 'k1', '{"on":false}', 'gate-unlock-1', 'app', (t.conf(A, H, 'k1', '{"on":false}')->>'confirmation_id')::uuid);
  c1 := (r->>'command_id')::bigint;
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.3 an unlock request is recorded as requested, never as the lock state', r->>'status' = 'queued' and st.requested = '{"on":false}'::jsonb and st.state->>'on' = 'true' and st.confirmed, r);
  -- An out-of-order report that happens to match the request must not clear it or change the state.
  perform t.hub(format($q$select to_jsonb(public.hub_report_states(%L, %L::jsonb))$q$, H,
    jsonb_build_array(jsonb_build_object('device_id', 'k1', 'state', jsonb_build_object('on', false, 'value', 0, 'changedAt', t0 - 9000)))));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.4 a stale report matching the request neither unlocks the shown state nor clears the request', st.state->>'on' = 'true' and st.requested = '{"on":false}'::jsonb, to_jsonb(st));
  -- The real (newer) device report confirms it and clears the request.
  perform t.hub(format($q$select to_jsonb(public.hub_report_states(%L, %L::jsonb))$q$, H,
    jsonb_build_array(jsonb_build_object('device_id', 'k1', 'state', jsonb_build_object('on', false, 'value', 0, 'changedAt', t0)))));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.5 the newer device report confirms the unlock and clears the request', st.state->>'on' = 'false' and st.requested is null and st.confirmed, to_jsonb(st));
  -- A lock command that the hub fails to execute: the request is cleared and the error recorded; state unchanged.
  r := t.cmd(A, H, 'k1', '{"on":true}', 'gate-lock-fail', 'app');
  c2 := (r->>'command_id')::bigint;
  perform t.hub(format($q$select coalesce(jsonb_agg(id), '[]') from public.hub_claim_commands(%L, 'hub-1', 50)$q$, H));
  perform t.hub(format($q$select to_jsonb(public.hub_ack_commands(%L, %L::jsonb))$q$, H, jsonb_build_array(jsonb_build_object('id', c2, 'ok', false, 'error', 'unavailable'))));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.6 a failed lock command clears the request and keeps the last confirmed state (unlocked)', st.requested is null and st.last_error = 'unavailable' and st.state->>'on' = 'false' and st.last_command_id = c2, to_jsonb(st));
  -- A command that expires before anyone executes it (hub offline): the request is cleared.
  r := t.cmd(A, H, 'k1', '{"on":true}', 'gate-lock-expire', 'app');
  update public.device_commands set expires_at = now() - interval '1 second' where id = (r->>'command_id')::bigint;
  perform t.hub(format($q$select coalesce(jsonb_agg(id), '[]') from public.hub_claim_commands(%L, 'hub-1', 50)$q$, H));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.7 an expired command clears the request and records why', st.requested is null and st.last_error = 'expired'
    and (select status from public.device_commands where id = (r->>'command_id')::bigint) = 'expired', to_jsonb(st));
  -- Concurrent lock and unlock from two phones: both are queued in order; the state follows only device reports.
  r := t.cmd(N, H, 'k1', '{"on":true}', 'gate-conc-lock', 'app');
  perform t.ok('12.8 concurrent: lock from one phone is queued', r->>'status' = 'queued', r);
  r := t.cmd(A, H, 'k1', '{"on":false}', 'gate-conc-unlock', 'app', (t.conf(A, H, 'k1', '{"on":false}')->>'confirmation_id')::uuid);
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.9 concurrent: the later unlock request (with confirmation) becomes the requested state, the lock state is untouched',
    r->>'status' = 'queued' and st.requested = '{"on":false}'::jsonb and st.state->>'on' = 'false' and st.last_command_id = (r->>'command_id')::bigint, to_jsonb(st));
  r := t.cmd(A, H, 'k1', '{"on":false}', 'gate-conc-unlock-noconf', 'app');
  perform t.ok('12.10 concurrent: an unlock without confirmation is still refused', r->>'error' = 'CONFIRMATION_REQUIRED', r);
  -- A non-runner phone cannot report the lock while the hub is active, whatever it claims.
  r := t.u(A, format($q$select public.report_device_state(%L, '[{"device_id":"k1","state":{"on":true,"changedAt":%s}}]'::jsonb, 'phone')$q$, H, t0 + 60000));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.11 a phone cannot report the lock state while the hub runs (not_trusted)', r->'rejected'->0->>'reason' = 'not_trusted' and st.state->>'on' = 'false', r);
  -- Without a hub the runner phone reports (unconfirmed); an older phone report cannot overwrite a newer hub state.
  update public.household_state set data = data - 'runner' - 'hubSeen' where household_id = H;
  r := t.u(A, format($q$select public.report_device_state(%L, '[{"device_id":"k1","state":{"on":true,"changedAt":%s}}]'::jsonb, 'phone')$q$, H, t0 - 20000));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.12 an older phone report cannot overwrite a newer confirmed hub state', (r->>'accepted')::int = 1 and st.state->>'on' = 'false' and st.confirmed and st.source = 'hub', to_jsonb(st));
  r := t.u(A, format($q$select public.report_device_state(%L, '[{"device_id":"k1","state":{"on":true,"changedAt":%s}}]'::jsonb, 'phone')$q$, H, t0 + 1000));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.13 a newer runner-phone report is shown as last known, never as confirmed', st.state->>'on' = 'true' and not st.confirmed and st.source = 'client', to_jsonb(st));
  -- A stored time far in the future (clock error) cannot block real reports forever.
  update public.device_state set state = jsonb_build_object('on', false, 'changedAt', t0 + 86400000), source = 'hub' where household_id = H and device_id = 'k1';
  perform t.hub(format($q$select to_jsonb(public.hub_report_states(%L, %L::jsonb))$q$, H,
    jsonb_build_array(jsonb_build_object('device_id', 'k1', 'state', jsonb_build_object('on', true, 'value', 0, 'changedAt', t0 + 2000)))));
  select * into st from public.device_state where household_id = H and device_id = 'k1';
  perform t.ok('12.14 a future-dated stored state does not block a real hub report', st.state->>'on' = 'true' and st.confirmed, to_jsonb(st));
end $$;

-- ---------------------------------------------------------------------------------------------------
-- Report
-- ---------------------------------------------------------------------------------------------------
\pset format aligned
\pset border 1
select n, case when ok then 'PASS' else 'FAIL' end as result, name,
  case when ok then '' else left(coalesce(detail::text, ''), 160) end as detail
from t.results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed, count(*) as total from t.results;
do $$ begin
  if exists (select 1 from t.results where not ok) then raise exception 'SECURITY TESTS FAILED'; end if;
end $$;
