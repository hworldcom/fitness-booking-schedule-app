-- MOV-315: explicit owner-managed AI entitlement; installation grants nobody.
create table app.premium_ai_entitlements (
  run_id uuid not null,
  profile_id uuid not null,
  auth_user_id uuid not null,
  enabled boolean not null,
  revision integer not null check (revision between 1 and 1000000),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (run_id, profile_id),
  foreign key (run_id, profile_id)
    references app.demo_run_participants(run_id, profile_id) on delete cascade
);

-- Command receipts deliberately outlive membership/profile deletion. They contain
-- no email, prompt or conversation. A receipt is historical, not current access.
create table app.premium_ai_access_events (
  operation_id uuid primary key,
  run_id uuid not null,
  profile_id uuid not null,
  auth_user_id uuid not null,
  expected_revision integer not null check (expected_revision between 0 and 999999),
  revision integer not null check (revision = expected_revision + 1),
  enabled boolean not null,
  reason text not null check (length(reason) between 10 and 500 and reason !~ '[[:cntrl:]]'),
  operator_reference text not null check (length(operator_reference) between 3 and 120 and operator_reference !~ '[[:cntrl:]]'),
  created_at timestamptz not null default statement_timestamp(),
  unique (run_id, profile_id, revision)
);
alter table app.premium_ai_entitlements owner to app_owner;
alter table app.premium_ai_access_events owner to app_owner;
alter table app.premium_ai_entitlements enable row level security;
alter table app.premium_ai_entitlements force row level security;
alter table app.premium_ai_access_events enable row level security;
alter table app.premium_ai_access_events force row level security;
revoke all on app.premium_ai_entitlements, app.premium_ai_access_events
  from public, anon, authenticated, service_role, app_runtime,
    app_notification_worker, app_media_worker, app_calendar_worker;
create policy internal on app.premium_ai_entitlements to app_owner using (true) with check (true);
create policy internal on app.premium_ai_access_events to app_owner using (true) with check (true);

create function app.reject_premium_ai_audit_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'premium AI audit is immutable' using errcode = 'P0001';
end $$;
alter function app.reject_premium_ai_audit_change() owner to app_owner;
revoke all on function app.reject_premium_ai_audit_change() from public;
create trigger immutable_premium_ai_event before update or delete on app.premium_ai_access_events
  for each row execute function app.reject_premium_ai_audit_change();
create trigger immutable_premium_ai_event_truncate before truncate on app.premium_ai_access_events
  for each statement execute function app.reject_premium_ai_audit_change();

-- Only the NOLOGIN function owner can use these management policies. Locking
-- reads need an UPDATE policy; WITH CHECK false permits no actual row mutation.
do $$ declare relation text; begin
  foreach relation in array array['profiles', 'demo_run_participants', 'demo_runs'] loop
    execute format('create policy premium_ai_management_read on app.%I for select to app_owner using (current_setting(''app.premium_ai_management'', true) = ''on'')', relation);
    execute format('create policy premium_ai_management_lock on app.%I for update to app_owner using (current_setting(''app.premium_ai_management'', true) = ''on'') with check (false)', relation);
  end loop;
end $$;

create function app.set_premium_ai_access(
  requested_profile uuid, requested_run uuid, requested_auth uuid,
  requested_operation uuid, expected_revision integer, requested_enabled boolean,
  requested_reason text, requested_operator text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  receipt app.premium_ai_access_events;
  current_revision integer;
  bound_auth uuid;
  normalized_reason text := btrim(requested_reason);
  normalized_operator text := btrim(requested_operator);
  previous_management text := current_setting('app.premium_ai_management', true);
begin
  if requested_profile is null or requested_run is null or requested_auth is null
    or requested_operation is null or requested_enabled is null
    or expected_revision is null or expected_revision not between 0 and 999999
    or normalized_reason is null or length(normalized_reason) not between 10 and 500
    or normalized_reason ~ '[[:cntrl:]]' or normalized_operator is null
    or length(normalized_operator) not between 3 and 120 or normalized_operator ~ '[[:cntrl:]]' then
    raise exception 'premium AI assignment is invalid' using errcode = '22023';
  end if;

  -- Fixed order: command first, then target. Serialize absent rows too.
  perform pg_advisory_xact_lock(hashtextextended(requested_operation::text, 3150));
  select * into receipt from app.premium_ai_access_events where operation_id = requested_operation;
  if found then
    if receipt.profile_id <> requested_profile or receipt.run_id <> requested_run
      or receipt.auth_user_id <> requested_auth or receipt.expected_revision <> expected_revision
      or receipt.enabled <> requested_enabled or receipt.reason <> normalized_reason
      or receipt.operator_reference <> normalized_operator then
      raise exception 'premium AI command payload changed' using errcode = '40001';
    end if;
    return jsonb_build_object('operationId', receipt.operation_id, 'premium', receipt.enabled, 'revision', receipt.revision);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(requested_run::text || ':' || requested_profile::text, 3151));

  perform set_config('app.premium_ai_management', 'on', true);
  select p.auth_user_id into bound_auth from app.profiles p
    where p.id = requested_profile and p.record_source = 'user' and p.claimed_at is not null for share;
  if not found or bound_auth is distinct from requested_auth then
    raise exception 'premium AI identity is invalid' using errcode = '22023';
  end if;
  perform 1 from app.demo_runs where id = requested_run for share;
  if not found then
    raise exception 'premium AI dataset is invalid' using errcode = '22023';
  end if;
  perform 1 from app.demo_run_participants
    where run_id = requested_run and profile_id = requested_profile for share;
  if not found or (requested_enabled and not app.staff_account_active(requested_profile, requested_run)) then
    raise exception 'premium AI account is unavailable' using errcode = '22023';
  end if;
  perform set_config('app.premium_ai_management', coalesce(previous_management, ''), true);

  -- Retained receipts prevent revision reuse after membership deletion/recreation.
  select coalesce(max(e.revision), 0) into current_revision from app.premium_ai_access_events e
    where e.run_id = requested_run and e.profile_id = requested_profile;
  if current_revision <> expected_revision then
    raise exception 'premium AI assignment changed' using errcode = '40001';
  end if;
  insert into app.premium_ai_entitlements(run_id, profile_id, auth_user_id, enabled, revision)
    values (requested_run, requested_profile, requested_auth, requested_enabled, expected_revision + 1)
    on conflict (run_id, profile_id) do update set
      auth_user_id = excluded.auth_user_id, enabled = excluded.enabled,
      revision = excluded.revision, updated_at = statement_timestamp();
  insert into app.premium_ai_access_events(operation_id, run_id, profile_id, auth_user_id,
    expected_revision, revision, enabled, reason, operator_reference)
    values (requested_operation, requested_run, requested_profile, requested_auth,
      expected_revision, expected_revision + 1, requested_enabled, normalized_reason, normalized_operator);
  return jsonb_build_object('operationId', requested_operation, 'premium', requested_enabled, 'revision', expected_revision + 1);
end $$;
alter function app.set_premium_ai_access(uuid, uuid, uuid, uuid, integer, boolean, text, text) owner to app_owner;
revoke all on function app.set_premium_ai_access(uuid, uuid, uuid, uuid, integer, boolean, text, text)
  from public, anon, authenticated, service_role, app_runtime,
    app_notification_worker, app_media_worker, app_calendar_worker;

create function app.current_premium_ai_access() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  selected app.premium_ai_entitlements;
  previous_management text := current_setting('app.premium_ai_management', true);
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'premium AI access unavailable' using errcode = '42501';
  end if;
  -- Lock the original identity/membership before reading access. Rebinding or
  -- suspending the actor cannot interleave with this protected SQL transaction.
  perform set_config('app.premium_ai_management', 'on', true);
  perform 1 from app.profiles where id = current_setting('app.current_profile_id')::uuid
    and auth_user_id = current_setting('app.current_auth_user_id')::uuid
    and record_source = 'user' and claimed_at is not null for share;
  if not found then raise exception 'premium AI access unavailable' using errcode = '42501'; end if;
  perform 1 from app.demo_runs where id = current_setting('app.current_run_id')::uuid
    and status = 'active' and catalogue_visibility = 'public' for share;
  if not found then raise exception 'premium AI access unavailable' using errcode = '42501'; end if;
  perform 1 from app.demo_run_participants where run_id = current_setting('app.current_run_id')::uuid
    and profile_id = current_setting('app.current_profile_id')::uuid
    and status = 'active' and role = current_setting('app.current_run_role') for share;
  if not found then raise exception 'premium AI access unavailable' using errcode = '42501'; end if;
  perform set_config('app.premium_ai_management', coalesce(previous_management, ''), true);
  -- Keep the short transaction open through the protected SQL/admission step,
  -- never across provider network I/O. Already-issued requests cannot be undone.
  -- A concurrent owner revoke waits; a later transaction observes the revocation.
  select * into selected from app.premium_ai_entitlements
    where profile_id = current_setting('app.current_profile_id')::uuid
      and run_id = current_setting('app.current_run_id')::uuid for share;
  if not found then
    return jsonb_build_object('premium', false, 'revision', 0);
  end if;
  return jsonb_build_object('premium', selected.enabled
    and selected.auth_user_id = current_setting('app.current_auth_user_id')::uuid
    and app.staff_account_active(selected.profile_id, selected.run_id),
    'revision', selected.revision);
end $$;
alter function app.current_premium_ai_access() owner to app_owner;
revoke all on function app.current_premium_ai_access()
  from public, anon, authenticated, service_role, app_runtime,
    app_notification_worker, app_media_worker, app_calendar_worker;
grant execute on function app.current_premium_ai_access() to app_runtime;
