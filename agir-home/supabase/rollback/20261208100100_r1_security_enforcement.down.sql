-- ROLLBACK for 20261208100100_r1_security_enforcement.sql
-- Restores the exact pre-R1 write paths. Run only with owner approval, and only if the R1 client must be rolled back
-- too (older clients need direct writes). Deletes no data.
-- Deliberately NOT restored: TRUNCATE for anon/authenticated (no client ever used it; it bypasses RLS).

drop trigger if exists agir_guard_household_state on public.household_state;
drop function if exists public.agir_guard_household_state();
drop function if exists public.agir_log_state_blocked(uuid, text[]);
drop function if exists public.agir_state_key_allowed(text, text, jsonb, boolean, jsonb, jsonb);

grant insert, update, delete on public.device_commands to authenticated;
grant insert, update, delete on public.device_state to authenticated;
drop policy if exists "medlemmar skickar kommandon" on public.device_commands;
create policy "medlemmar skickar kommandon" on public.device_commands for insert with check (public.is_member(household_id) and created_by = auth.uid());
drop policy if exists "medlemmar klarmarkerar" on public.device_commands;
create policy "medlemmar klarmarkerar" on public.device_commands for update using (public.is_member(household_id)) with check (public.is_member(household_id));
drop policy if exists "medlemmar sparar enheter" on public.device_state;
create policy "medlemmar sparar enheter" on public.device_state for insert with check (public.is_member(household_id));
drop policy if exists "medlemmar ändrar enheter" on public.device_state;
create policy "medlemmar ändrar enheter" on public.device_state for update using (public.is_member(household_id)) with check (public.is_member(household_id));

-- join_household as in production 2026-12-07 (raises on a wrong code, no rate limit)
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
revoke execute on function public.join_household(text, text) from public, anon;
grant execute on function public.join_household(text, text) to authenticated;
