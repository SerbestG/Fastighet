-- ROLLBACK for 20261208100000_r1_security_foundation.sql
-- Precondition: 20261208100100_r1_security_enforcement.down.sql has been run first (if enforcement was applied).
-- Removes the R1 functions and triggers. Tables (devices, command_confirmations, security_events, join_attempts) and the
-- new columns on device_commands / device_state are KEPT so that no data (including the security audit log) is lost;
-- they are inert without the functions, and existing clients ignore the extra columns.

drop trigger if exists agir_after_household_state on public.household_state;
drop trigger if exists agir_audit_members on public.household_members;
drop trigger if exists agir_device_state_order on public.device_state;
drop trigger if exists agir_command_finished on public.device_commands;

drop function if exists public.authorize_device_command(uuid, text, jsonb, text);
drop function if exists public.request_confirmation(uuid, text, jsonb, text);
drop function if exists public.command_device(uuid, text, jsonb, text, text, uuid, text);
drop function if exists public.set_alarm_mode(uuid, text, text, text, uuid, text);
drop function if exists public.report_device_state(uuid, jsonb, text);
drop function if exists public.claim_device_command(uuid, bigint);
drop function if exists public.complete_device_command(uuid, bigint, boolean, text);
drop function if exists public.hub_claim_commands(uuid, text, int);
drop function if exists public.hub_ack_commands(uuid, jsonb);
drop function if exists public.hub_report_states(uuid, jsonb);
drop function if exists public.hub_presence(uuid);
drop function if exists public.hub_set_runner(uuid, text, text);
drop function if exists public.agir_after_household_state();
drop function if exists public.agir_audit_members();
drop function if exists public.agir_device_state_order();
drop function if exists public.agir_command_finished();
drop function if exists public.agir_hub_active(uuid);
drop function if exists public.agir_error(text, text, jsonb);
drop function if exists public.agir_consume_confirmation(uuid, uuid, uuid, text, text, text, text);
drop function if exists public.agir_authorize_alarm(uuid, uuid, text, text);
drop function if exists public.agir_authorize(uuid, uuid, text, jsonb, text);
drop function if exists public.agir_command_hash(text, text, jsonb);
drop function if exists public.agir_valid_patch(jsonb);
drop function if exists public.agir_classify(text, text, text, jsonb);
drop function if exists public.agir_sync_devices(uuid);
drop function if exists public.agir_kind_from_entity(text);
drop function if exists public.agir_builtin_devices();
drop function if exists public.agir_member(uuid, uuid);
drop function if exists public.agir_log_security(uuid, uuid, text, jsonb);

-- Optional, ONLY after exporting security_events if it must be kept, and with explicit owner approval:
--   drop table public.command_confirmations; drop table public.join_attempts;
--   drop table public.devices; drop table public.security_events;
