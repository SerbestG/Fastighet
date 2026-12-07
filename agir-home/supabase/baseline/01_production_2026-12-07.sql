-- Reproduction of the 15 migrations applied to production (project owbfmtzlcbezfhpheyje) as of 2026-12-07,
-- copied from supabase_migrations.schema_migrations (read-only query). Already applied in production:
-- this file is only used to build the LOCAL test database. Do not apply it anywhere.

-- ===== 20261201190526 agir_home_hushall =====
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  invite_code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'vuxen' check (role in ('agare', 'vuxen', 'barn', 'gast')),
  display_name text not null default '' check (char_length(display_name) <= 40),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index on public.household_members (user_id);

create table public.household_state (
  household_id uuid primary key references public.households(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  client_id text
);

create table public.room_photos (
  household_id uuid not null references public.households(id) on delete cascade,
  room text not null check (char_length(room) <= 40),
  data text not null check (char_length(data) < 600000),
  updated_at timestamptz not null default now(),
  primary key (household_id, room)
);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (household_id);

create table public.alerts (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('lacka', 'las', 'larm', 'agir', 'pris', 'test')),
  title text not null check (char_length(title) <= 120),
  body text not null default '' check (char_length(body) <= 400),
  source text not null default 'app',
  created_at timestamptz not null default now()
);
create index on public.alerts (household_id, created_at desc);

create table public.household_hub_tokens (
  household_id uuid primary key references public.households(id) on delete cascade,
  token text not null unique default encode(gen_random_bytes(24), 'hex'),
  created_at timestamptz not null default now()
);

create schema if not exists private;
create table private.config (key text primary key, value text not null);
revoke all on schema private from anon, authenticated;

create or replace function public.is_member(hh uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members m where m.household_id = hh and m.user_id = auth.uid());
$$;
create or replace function public.is_owner(hh uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members m where m.household_id = hh and m.user_id = auth.uid() and m.role = 'agare');
$$;

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_state enable row level security;
alter table public.room_photos enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.alerts enable row level security;
alter table public.household_hub_tokens enable row level security;

create policy "medlemmar ser hushållet" on public.households for select to authenticated using (public.is_member(id));
create policy "ägaren byter namn" on public.households for update to authenticated using (public.is_owner(id)) with check (public.is_owner(id));

create policy "medlemmar ser varandra" on public.household_members for select to authenticated using (public.is_member(household_id));
create policy "byt eget visningsnamn" on public.household_members for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid() and role = (select m.role from public.household_members m where m.household_id = household_members.household_id and m.user_id = auth.uid()));
create policy "ägaren tar bort medlemmar eller man går själv" on public.household_members for delete to authenticated using (user_id = auth.uid() or public.is_owner(household_id));

create policy "medlemmar läser inställningar" on public.household_state for select to authenticated using (public.is_member(household_id));
create policy "medlemmar sparar inställningar" on public.household_state for insert to authenticated with check (public.is_member(household_id));
create policy "medlemmar ändrar inställningar" on public.household_state for update to authenticated using (public.is_member(household_id)) with check (public.is_member(household_id));

create policy "medlemmar ser foton" on public.room_photos for select to authenticated using (public.is_member(household_id));
create policy "medlemmar lägger till foton" on public.room_photos for insert to authenticated with check (public.is_member(household_id));
create policy "medlemmar byter foton" on public.room_photos for update to authenticated using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy "medlemmar tar bort foton" on public.room_photos for delete to authenticated using (public.is_member(household_id));

create policy "egna push-prenumerationer" on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy "lägg till egen prenumeration" on public.push_subscriptions for insert to authenticated with check (user_id = auth.uid() and public.is_member(household_id));
create policy "ta bort egen prenumeration" on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());

create policy "medlemmar ser varningar" on public.alerts for select to authenticated using (public.is_member(household_id));

create policy "ägaren ser hubbnyckeln" on public.household_hub_tokens for select to authenticated using (public.is_owner(household_id));

create or replace function public.create_household(p_name text, p_display_name text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare hh uuid;
begin
  if auth.uid() is null then raise exception 'Inte inloggad'; end if;
  insert into public.households (name, created_by) values (trim(p_name), auth.uid()) returning id into hh;
  insert into public.household_members (household_id, user_id, role, display_name) values (hh, auth.uid(), 'agare', coalesce(trim(p_display_name), ''));
  insert into public.household_state (household_id, updated_by) values (hh, auth.uid());
  insert into public.household_hub_tokens (household_id) values (hh);
  return hh;
end $$;

create or replace function public.join_household(p_code text, p_display_name text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare hh uuid;
begin
  if auth.uid() is null then raise exception 'Inte inloggad'; end if;
  select id into hh from public.households where invite_code = upper(trim(p_code));
  if hh is null then raise exception 'Fel kod'; end if;
  insert into public.household_members (household_id, user_id, role, display_name)
    values (hh, auth.uid(), 'vuxen', coalesce(trim(p_display_name), ''))
    on conflict (household_id, user_id) do nothing;
  return hh;
end $$;

create or replace function public.new_invite_code(hh uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.is_owner(hh) then raise exception 'Bara ägaren'; end if;
  c := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  update public.households set invite_code = c where id = hh;
  return c;
end $$;

revoke execute on function public.create_household(text, text) from anon;
revoke execute on function public.join_household(text, text) from anon;
revoke execute on function public.new_invite_code(uuid) from anon;
revoke execute on function public.is_member(uuid) from anon;
revoke execute on function public.is_owner(uuid) from anon;

alter publication supabase_realtime add table public.household_state, public.room_photos, public.household_members, public.alerts;

-- ===== 20261201190548 agir_home_rattigheter =====
revoke execute on function public.create_household(text, text) from public, anon;
revoke execute on function public.join_household(text, text) from public, anon;
revoke execute on function public.new_invite_code(uuid) from public, anon;
revoke execute on function public.is_member(uuid) from public, anon;
revoke execute on function public.is_owner(uuid) from public, anon;
grant execute on function public.create_household(text, text) to authenticated;
grant execute on function public.join_household(text, text) to authenticated;
grant execute on function public.new_invite_code(uuid) to authenticated;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.is_owner(uuid) to authenticated;

-- ===== 20261201190559 agir_home_vapid =====
create or replace function public.agir_get_vapid() returns json
language sql security definer set search_path = '' as $$
  select json_build_object('public', (select value from private.config where key = 'vapid_public'), 'private', (select value from private.config where key = 'vapid_private'));
$$;
create or replace function public.agir_set_vapid(p_public text, p_private text) returns void
language sql security definer set search_path = '' as $$
  insert into private.config (key, value) values ('vapid_public', p_public), ('vapid_private', p_private)
  on conflict (key) do nothing;
$$;
revoke execute on function public.agir_get_vapid() from public, anon, authenticated;
revoke execute on function public.agir_set_vapid(text, text) from public, anon, authenticated;
grant execute on function public.agir_get_vapid() to service_role;
grant execute on function public.agir_set_vapid(text, text) to service_role;

-- ===== 20261201193435 agir_web_hembesok =====
create table public.leads (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 1 and 80),
  phone text not null check (char_length(phone) between 6 and 30),
  email text check (email is null or char_length(email) <= 120),
  postcode text check (postcode is null or char_length(postcode) <= 10),
  interest text[] not null default '{}' check (cardinality(interest) <= 8),
  message text check (message is null or char_length(message) <= 1000),
  source text not null default 'webb' check (char_length(source) <= 40),
  created_at timestamptz not null default now()
);
alter table public.leads enable row level security;
create policy "vem som helst kan skicka en förfrågan" on public.leads for insert to anon, authenticated with check (true);
revoke select, update, delete on public.leads from anon, authenticated;
grant insert on public.leads to anon, authenticated;

-- ===== 20261201205827 agir_home_kamerakanal =====
create policy "hushållets kameror: läsa" on realtime.messages for select to authenticated
  using (realtime.topic() like 'kamera-%' and public.is_member(nullif(substr(realtime.topic(), 8), '')::uuid));
create policy "hushållets kameror: skicka" on realtime.messages for insert to authenticated
  with check (realtime.topic() like 'kamera-%' and public.is_member(nullif(substr(realtime.topic(), 8), '')::uuid));

-- ===== 20261201211155 agir_home_kamerahandelser =====
create table public.camera_events (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  camera text not null check (char_length(camera) <= 40),
  image text check (image is null or char_length(image) < 400000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.camera_events (household_id, created_at desc);
alter table public.camera_events enable row level security;
create policy "medlemmar ser kamerahändelser" on public.camera_events for select to authenticated using (public.is_member(household_id));
create policy "medlemmar sparar kamerahändelser" on public.camera_events for insert to authenticated with check (public.is_member(household_id) and created_by = auth.uid());
create policy "medlemmar tar bort kamerahändelser" on public.camera_events for delete to authenticated using (public.is_member(household_id));
select cron.schedule('agir-rensa-kamerabilder', '15 3 * * *', $$delete from public.camera_events where created_at < now() - interval '30 days'$$);

-- ===== 20261201212719 agir_home_kameraklipp =====
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kameraklipp', 'kameraklipp', false, 8388608, array['video/webm', 'video/mp4'])
on conflict (id) do nothing;
create policy "hushållets klipp: se" on storage.objects for select to authenticated
  using (bucket_id = 'kameraklipp' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy "hushållets klipp: spara" on storage.objects for insert to authenticated
  with check (bucket_id = 'kameraklipp' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy "hushållets klipp: ta bort" on storage.objects for delete to authenticated
  using (bucket_id = 'kameraklipp' and public.is_member(((storage.foldername(name))[1])::uuid));
alter table public.camera_events add column clip text check (clip is null or char_length(clip) <= 200);
create policy "medlemmar lägger till klipp" on public.camera_events for update to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));

-- ===== 20261202124059 agir_home_ringklocka =====
create policy "hushållets dörr: läsa" on realtime.messages for select to authenticated
  using (realtime.topic() like 'dorr-%' and public.is_member(nullif(substr(realtime.topic(), 6), '')::uuid));
create policy "hushållets dörr: skicka" on realtime.messages for insert to authenticated
  with check (realtime.topic() like 'dorr-%' and public.is_member(nullif(substr(realtime.topic(), 6), '')::uuid));
alter table public.alerts drop constraint alerts_kind_check;
alter table public.alerts add constraint alerts_kind_check check (kind in ('lacka', 'las', 'larm', 'agir', 'pris', 'test', 'ring'));

-- ===== 20261202125005 agir_home_kamerahandelser_typ =====
alter table public.camera_events add column kind text not null default 'rorelse' check (kind in ('rorelse', 'ring'));
alter table public.camera_events add column answered_by text check (answered_by is null or char_length(answered_by) <= 40);

-- ===== 20261202151533 agir_home_behorigheter =====
alter table public.household_members add column if not exists perms jsonb not null default '{"ljus":true,"varme":true,"las":true,"larm":true,"kamera":true,"ladd":true}'::jsonb;
revoke update on public.household_members from authenticated, anon;
grant update (display_name) on public.household_members to authenticated;
create or replace function public.can_camera(hh uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.household_members m where m.household_id = hh and m.user_id = auth.uid()
    and (m.role = 'agare' or coalesce((m.perms->>'kamera')::boolean, true)));
$$;
create or replace function public.set_member(hh uuid, p_user uuid, p_role text, p_perms jsonb)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_owner(hh) then raise exception 'Bara ägaren kan ändra behörigheter'; end if;
  if p_role not in ('agare','vuxen','barn','gast') then raise exception 'Okänd roll'; end if;
  if p_user = auth.uid() and p_role <> 'agare' then raise exception 'Du kan inte ta bort din egen ägarroll'; end if;
  update public.household_members set role = p_role,
    perms = jsonb_build_object(
      'ljus', coalesce((p_perms->>'ljus')::boolean, true), 'varme', coalesce((p_perms->>'varme')::boolean, true),
      'las', coalesce((p_perms->>'las')::boolean, true), 'larm', coalesce((p_perms->>'larm')::boolean, true),
      'kamera', coalesce((p_perms->>'kamera')::boolean, true), 'ladd', coalesce((p_perms->>'ladd')::boolean, true))
  where household_id = hh and user_id = p_user;
end $$;
revoke execute on function public.set_member(uuid, uuid, text, jsonb) from anon, public;
grant execute on function public.set_member(uuid, uuid, text, jsonb) to authenticated;
revoke execute on function public.can_camera(uuid) from anon, public;
grant execute on function public.can_camera(uuid) to authenticated;
drop policy if exists "medlemmar ser kamerahändelser" on public.camera_events;
create policy "medlemmar ser kamerahändelser" on public.camera_events for select using (public.can_camera(household_id));
drop policy if exists "hushållets klipp: se" on storage.objects;
create policy "hushållets klipp: se" on storage.objects for select using (bucket_id = 'kameraklipp' and public.can_camera(((storage.foldername(name))[1])::uuid));
drop policy if exists "hushållets kameror: läsa" on realtime.messages;
create policy "hushållets kameror: läsa" on realtime.messages for select using (realtime.topic() like 'kamera-%' and public.can_camera((nullif(substr(realtime.topic(), 8), ''))::uuid));
drop policy if exists "hushållets kameror: skicka" on realtime.messages;
create policy "hushållets kameror: skicka" on realtime.messages for insert with check (realtime.topic() like 'kamera-%' and public.can_camera((nullif(substr(realtime.topic(), 8), ''))::uuid));

-- ===== 20261202153934 agir_home_gast_och_logg =====
alter table public.household_members add column if not exists expires_at timestamptz;
create or replace function public.is_member(hh uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.household_members m where m.household_id = hh and m.user_id = auth.uid()
    and (m.expires_at is null or m.expires_at > now()));
$$;
create or replace function public.can_camera(hh uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.household_members m where m.household_id = hh and m.user_id = auth.uid()
    and (m.expires_at is null or m.expires_at > now())
    and (m.role = 'agare' or coalesce((m.perms->>'kamera')::boolean, true)));
$$;
drop policy if exists "se egen medlemsrad" on public.household_members;
create policy "se egen medlemsrad" on public.household_members for select using (user_id = auth.uid());
drop function if exists public.set_member(uuid, uuid, text, jsonb);
create or replace function public.set_member(hh uuid, p_user uuid, p_role text, p_perms jsonb, p_expires timestamptz default null)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_owner(hh) then raise exception 'Bara ägaren kan ändra behörigheter'; end if;
  if p_role not in ('agare','vuxen','barn','gast') then raise exception 'Okänd roll'; end if;
  if p_user = auth.uid() and p_role <> 'agare' then raise exception 'Du kan inte ta bort din egen ägarroll'; end if;
  update public.household_members set role = p_role,
    expires_at = case when p_role = 'agare' then null else p_expires end,
    perms = jsonb_build_object(
      'ljus', coalesce((p_perms->>'ljus')::boolean, true), 'varme', coalesce((p_perms->>'varme')::boolean, true),
      'las', coalesce((p_perms->>'las')::boolean, true), 'larm', coalesce((p_perms->>'larm')::boolean, true),
      'kamera', coalesce((p_perms->>'kamera')::boolean, true), 'ladd', coalesce((p_perms->>'ladd')::boolean, true))
  where household_id = hh and user_id = p_user;
end $$;
revoke execute on function public.set_member(uuid, uuid, text, jsonb, timestamptz) from anon, public;
grant execute on function public.set_member(uuid, uuid, text, jsonb, timestamptz) to authenticated;
create or replace function public.join_household(p_code text, p_display_name text default '') returns uuid
language plpgsql security definer set search_path to '' as $$
declare hh uuid; utg timestamptz;
begin
  if auth.uid() is null then raise exception 'Inte inloggad'; end if;
  select id into hh from public.households where invite_code = upper(trim(p_code));
  if hh is null then raise exception 'Fel kod'; end if;
  select expires_at into utg from public.household_members where household_id = hh and user_id = auth.uid();
  if utg is not null and utg <= now() then raise exception 'Din gästtillgång har gått ut. Be ägaren förlänga den.'; end if;
  insert into public.household_members (household_id, user_id, role, display_name)
    values (hh, auth.uid(), 'vuxen', coalesce(trim(p_display_name), ''))
    on conflict (household_id, user_id) do nothing;
  return hh;
end $$;
create table if not exists public.household_log (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  at timestamptz not null default now(),
  cat text not null default 'agir' check (cat in ('sak','klim','energi','agir')),
  title text not null check (char_length(title) between 1 and 120),
  sub text not null default '' check (char_length(sub) <= 300),
  source text not null default 'hub' check (char_length(source) <= 40)
);
create index if not exists household_log_hh_at on public.household_log (household_id, at desc);
alter table public.household_log enable row level security;
create policy "medlemmar ser loggen" on public.household_log for select using (public.is_member(household_id));
alter publication supabase_realtime add table public.household_log;
select cron.schedule('agir-logg-rensa', '17 3 * * *', $$delete from public.household_log where at < now() - interval '30 days'$$);

-- ===== 20261202181037 agir_home_dorrkoder =====
create table if not exists public.door_codes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 40),
  code text not null check (code ~ '^[0-9]{4,8}$'),
  slot int not null check (slot between 1 and 250),
  valid_until timestamptz,
  status text not null default 'vantar' check (status in ('vantar','aktiv','fel','borttagen')),
  status_info text not null default '' check (char_length(status_info) <= 200),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (household_id, slot)
);
alter table public.door_codes enable row level security;
create policy "ägaren ser dörrkoder" on public.door_codes for select using (public.is_owner(household_id) or (user_id = auth.uid() and public.is_member(household_id)));
create policy "ägaren skapar dörrkoder" on public.door_codes for insert with check (public.is_owner(household_id) and created_by = auth.uid());
create policy "ägaren tar bort dörrkoder" on public.door_codes for update using (public.is_owner(household_id)) with check (public.is_owner(household_id));
alter publication supabase_realtime add table public.door_codes;
select cron.schedule('agir-dorrkoder-rensa', '23 3 * * *', $$delete from public.door_codes where status = 'borttagen' and created_at < now() - interval '7 days'$$);

-- ===== 20261202181930 agir_home_dorrkoder_plats =====
alter table public.door_codes drop constraint if exists door_codes_household_id_slot_key;
create unique index if not exists door_codes_ledig_plats on public.door_codes (household_id, slot) where status <> 'borttagen';

-- ===== 20261204091436 agir_home_realtid_enheter =====
create table if not exists public.device_state (
  household_id uuid not null references public.households(id) on delete cascade,
  device_id text not null check (char_length(device_id) between 1 and 40),
  state jsonb not null,
  updated_at timestamptz not null default now(),
  client text not null default '' check (char_length(client) <= 40),
  primary key (household_id, device_id)
);
alter table public.device_state enable row level security;
create policy "medlemmar ser enheter" on public.device_state for select using (public.is_member(household_id));
create policy "medlemmar sparar enheter" on public.device_state for insert with check (public.is_member(household_id));
create policy "medlemmar ändrar enheter" on public.device_state for update using (public.is_member(household_id)) with check (public.is_member(household_id));
alter publication supabase_realtime add table public.device_state;
alter table public.device_state replica identity full;

create table if not exists public.device_commands (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  device_id text not null check (char_length(device_id) between 1 and 40),
  patch jsonb not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  client text not null default '' check (char_length(client) <= 40),
  done_at timestamptz
);
create index if not exists device_commands_vantande on public.device_commands (household_id, created_at) where done_at is null;
alter table public.device_commands enable row level security;
create policy "medlemmar ser kommandon" on public.device_commands for select using (public.is_member(household_id));
create policy "medlemmar skickar kommandon" on public.device_commands for insert with check (public.is_member(household_id) and created_by = auth.uid());
create policy "medlemmar klarmarkerar" on public.device_commands for update using (public.is_member(household_id)) with check (public.is_member(household_id));
alter publication supabase_realtime add table public.device_commands;
select cron.schedule('agir-kommandon-rensa', '41 3 * * *', $$delete from public.device_commands where created_at < now() - interval '1 day'$$);

create table if not exists public.device_history (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  device_id text not null check (char_length(device_id) between 1 and 40),
  on_ boolean,
  value numeric,
  at timestamptz not null default now(),
  user_id uuid default auth.uid()
);
create index if not exists device_history_hh_at on public.device_history (household_id, at desc);
alter table public.device_history enable row level security;
create policy "medlemmar ser historik" on public.device_history for select using (public.is_member(household_id));
create policy "medlemmar sparar historik" on public.device_history for insert with check (public.is_member(household_id) and user_id = auth.uid());
select cron.schedule('agir-historik-rensa', '47 3 * * *', $$delete from public.device_history where at < now() - interval '30 days'$$);

create table if not exists public.member_presence (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  hemma boolean not null,
  source text not null default 'app' check (source in ('app','hub')),
  updated_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
alter table public.member_presence enable row level security;
create policy "medlemmar ser närvaro" on public.member_presence for select using (public.is_member(household_id));
create policy "egen närvaro" on public.member_presence for insert with check (public.is_member(household_id) and user_id = auth.uid());
create policy "ändra egen närvaro" on public.member_presence for update using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_member(household_id));
alter publication supabase_realtime add table public.member_presence;

-- ===== 20261204222723 kamera_abonnemang =====
create table if not exists public.household_abonnemang (
  household_id uuid primary key references public.households(id) on delete cascade,
  kamera_aktiv boolean not null default true,
  andrad timestamptz not null default now()
);
alter table public.household_abonnemang enable row level security;
create policy "medlemmar ser abonnemanget" on public.household_abonnemang for select using (public.is_member(household_id));
create or replace function public.kamera_aktiv(hh uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce((select a.kamera_aktiv from public.household_abonnemang a where a.household_id = hh), true);
$$;
create or replace function public.can_camera(hh uuid)
 returns boolean language sql stable security definer set search_path to '' as $function$
  select public.kamera_aktiv(hh) and exists (select 1 from public.household_members m where m.household_id = hh and m.user_id = auth.uid()
    and (m.expires_at is null or m.expires_at > now())
    and (m.role = 'agare' or coalesce((m.perms->>'kamera')::boolean, true)));
$function$;
