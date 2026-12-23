-- MOV-318: atomic location command receipts; existing writers remain authoritative.
create table app.coach_location_commands (
  operation_id uuid primary key check (operation_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  auth_user_id uuid not null,
  run_id uuid not null,
  profile_id uuid not null,
  run_role text not null check (run_role in ('member','operator')),
  action text not null check (action in ('create','update','set-primary','deactivate')),
  payload_digest bytea not null check (octet_length(payload_digest)=32),
  result jsonb not null check (jsonb_typeof(result)='object' and pg_column_size(result)<=2048),
  created_at timestamptz not null default statement_timestamp()
);
-- No cascading foreign keys or pruning: a deleted identity cannot make an old ID reusable.
alter table app.coach_location_commands owner to app_owner;
alter table app.coach_location_commands enable row level security;
alter table app.coach_location_commands force row level security;
revoke all on app.coach_location_commands from public,anon,authenticated,service_role,app_runtime,
  app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker;
create policy internal on app.coach_location_commands to app_owner using(true) with check(true);

create function app.reject_coach_location_command_change() returns trigger
language plpgsql set search_path='' as $$
begin raise exception 'location command history is immutable' using errcode='P0001';end $$;
alter function app.reject_coach_location_command_change() owner to app_owner;
revoke all on function app.reject_coach_location_command_change() from public;
create trigger immutable_location_command before update or delete on app.coach_location_commands
  for each row execute function app.reject_coach_location_command_change();
create trigger immutable_location_command_truncate before truncate on app.coach_location_commands
  for each statement execute function app.reject_coach_location_command_change();

-- Internal locking policies add no ordinary-runtime authority.
do $$ declare relation text;begin
  foreach relation in array array['profiles','demo_runs','demo_run_participants','coach_profiles','coach_applications'] loop
    execute format('create policy location_command_read on app.%I for select to app_owner using(current_setting(''app.location_command_management'',true)=''on'')',relation);
    execute format('create policy location_command_lock on app.%I for update to app_owner using(current_setting(''app.location_command_management'',true)=''on'') with check(false)',relation);
  end loop;
end $$;
create policy location_command_read on app.coach_training_locations for select to app_owner
  using(current_setting('app.location_command_management',true)='on');

create function app.coach_location_payload_digest(args jsonb) returns bytea
language plpgsql stable set search_path='' as $$
declare keys text[]; expected text[]; action text; key text; value jsonb; canonical jsonb:=args;
begin
  if jsonb_typeof(args) is distinct from 'object' or pg_column_size(args)>4096 then
    raise exception 'invalid location command' using errcode='22023';end if;
  action:=args->>'action';
  if jsonb_typeof(args->'action') is distinct from 'string' then
    raise exception 'invalid location action' using errcode='22023';end if;
  if action in ('create','update') then
    expected:=array['action','publicName','gymId','publicLocationLabel','latitude','longitude','locationSource','locationProvider'];
    if action='update' then expected:=expected||array['locationId','expectedUpdatedAt'];end if;
  elsif action='set-primary' then
    expected:=array['action','locationId','expectedUpdatedAt','primaryLocationId','primaryUpdatedAt'];
  elsif action='deactivate' then
    expected:=array['action','locationId','expectedUpdatedAt','replacementId','replacementUpdatedAt'];
  else raise exception 'invalid location action' using errcode='22023';end if;
  select array_agg(k order by k) into keys from jsonb_object_keys(args) k;
  select array_agg(k order by k) into expected from unnest(expected) k;
  if keys is distinct from expected then raise exception 'invalid location fields' using errcode='22023';end if;
  foreach key in array keys loop
    value:=args->key;
    if key in ('gymId','locationId','primaryLocationId','replacementId') then
      if value='null'::jsonb and key in ('gymId','replacementId') then continue;end if;
      if jsonb_typeof(value) is distinct from 'string' or (args->>key) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'invalid location reference' using errcode='22023';end if;
    elsif key in ('expectedUpdatedAt','primaryUpdatedAt','replacementUpdatedAt') then
      if key='replacementUpdatedAt' and value='null'::jsonb then continue;end if;
      if jsonb_typeof(value) is distinct from 'string' or (args->>key) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
        or not isfinite((args->>key)::timestamptz) then
        raise exception 'invalid location version' using errcode='22023';end if;
    elsif key in ('latitude','longitude') then
      if value<>'null'::jsonb and jsonb_typeof(value) is distinct from 'number' then
        raise exception 'invalid location coordinates' using errcode='22023';end if;
      if value<>'null'::jsonb then
        canonical:=jsonb_set(canonical,array[key],to_jsonb(trim_scale((args->>key)::numeric)));
      end if;
    elsif key<>'action' then
      if value<>'null'::jsonb and (jsonb_typeof(value) is distinct from 'string' or length(args->>key)>240) then
        raise exception 'invalid location details' using errcode='22023';end if;
    end if;
  end loop;
  if action='deactivate' and ((args->'replacementId'='null'::jsonb)<>(args->'replacementUpdatedAt'='null'::jsonb)) then
    raise exception 'invalid location replacement' using errcode='22023';end if;
  -- Canonical JSONB binds all exact domain inputs, without retaining their text.
  return sha256(convert_to(canonical::text,'UTF8'));
end $$;
alter function app.coach_location_payload_digest(jsonb) owner to app_owner;
revoke all on function app.coach_location_payload_digest(jsonb) from public;

create function app.lock_owned_coach_location_commands() returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid;dataset uuid;coach app.coach_profiles;coach_status text;
  previous_flag text:=current_setting('app.location_command_management',true);
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'location actor unavailable' using errcode='42501';end if;
  actor:=current_setting('app.current_profile_id')::uuid;dataset:=current_setting('app.current_run_id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended(concat(dataset::text,':',actor::text),0));
  perform set_config('app.location_command_management','on',true);
  perform 1 from app.profiles where id=actor and auth_user_id=current_setting('app.current_auth_user_id')::uuid
    and record_source='user' and claimed_at is not null for share;
  if not found then raise exception 'location actor unavailable' using errcode='42501';end if;
  perform 1 from app.demo_runs where id=dataset and status='active' and catalogue_visibility='public' for share;
  if not found then raise exception 'location dataset unavailable' using errcode='42501';end if;
  perform 1 from app.demo_run_participants where run_id=dataset and profile_id=actor
    and role=current_setting('app.current_run_role') and status='active' for share;
  if not found then raise exception 'location membership unavailable' using errcode='42501';end if;
  select a.status into coach_status from app.coach_applications a where a.profile_id=actor for share;
  select * into coach from app.coach_profiles where run_id=dataset and profile_id=actor for share;
  if not found or not coalesce((coach.is_demo or coach_status='approved' or (coach_status in ('pending','rejected') and coach.visibility='hidden')),false)
    or not app.staff_account_active(actor,dataset) then
    raise exception 'location capability unavailable' using errcode='42501';end if;
  perform set_config('app.location_command_management',coalesce(previous_flag,''),true);
exception when others then
  perform set_config('app.location_command_management',coalesce(previous_flag,''),true);raise;
end $$;
alter function app.lock_owned_coach_location_commands() owner to app_owner;
revoke all on function app.lock_owned_coach_location_commands() from public;

create function app.current_coach_location_command(requested_operation uuid,args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare receipt app.coach_location_commands;digest bytea;
begin
  perform app.lock_owned_coach_location_commands();
  if requested_operation is null or requested_operation::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception 'invalid location operation' using errcode='22023';end if;
  digest:=app.coach_location_payload_digest(args);
  select * into receipt from app.coach_location_commands where operation_id=requested_operation
    and run_id=current_setting('app.current_run_id')::uuid and profile_id=current_setting('app.current_profile_id')::uuid
    and auth_user_id=current_setting('app.current_auth_user_id')::uuid and run_role=current_setting('app.current_run_role');
  if not found then return null;end if;
  if receipt.payload_digest<>digest then raise exception 'location command conflicts' using errcode='P0001';end if;
  return receipt.result;
end $$;
alter function app.current_coach_location_command(uuid,jsonb) owner to app_owner;

create function app.coach_location_command(requested_operation uuid,args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare receipt app.coach_location_commands;digest bytea;target uuid;location app.coach_training_locations;
  primary_location jsonb;answer jsonb;previous_flag text:=current_setting('app.location_command_management',true);
begin
  perform app.lock_owned_coach_location_commands();
  if requested_operation is null or requested_operation::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception 'invalid location operation' using errcode='22023';end if;
  digest:=app.coach_location_payload_digest(args);
  select * into receipt from app.coach_location_commands where operation_id=requested_operation;
  if found then
    if receipt.run_id<>current_setting('app.current_run_id')::uuid or receipt.profile_id<>current_setting('app.current_profile_id')::uuid
      or receipt.auth_user_id<>current_setting('app.current_auth_user_id')::uuid or receipt.run_role<>current_setting('app.current_run_role') then
      raise exception 'location command unavailable' using errcode='42501';end if;
    if receipt.payload_digest<>digest then raise exception 'location command conflicts' using errcode='P0001';end if;
    return receipt.result;
  end if;
  target:=(args->>'locationId')::uuid;
  if args->>'action'='create' then
    target:=app.create_owned_coach_training_location(args->>'publicName',(args->>'gymId')::uuid,args->>'publicLocationLabel',
      (args->>'latitude')::numeric,(args->>'longitude')::numeric,args->>'locationSource',args->>'locationProvider');
  elsif args->>'action'='update' then
    perform app.update_owned_coach_training_location(target,(args->>'expectedUpdatedAt')::timestamptz,args->>'publicName',
      (args->>'gymId')::uuid,args->>'publicLocationLabel',(args->>'latitude')::numeric,(args->>'longitude')::numeric,
      args->>'locationSource',args->>'locationProvider');
  elsif args->>'action'='set-primary' then
    perform app.set_owned_coach_primary_location(target,(args->>'expectedUpdatedAt')::timestamptz,
      (args->>'primaryLocationId')::uuid,(args->>'primaryUpdatedAt')::timestamptz);
  else
    perform app.deactivate_owned_coach_training_location(target,(args->>'expectedUpdatedAt')::timestamptz,
      (args->>'replacementId')::uuid,(args->>'replacementUpdatedAt')::timestamptz);
  end if;
  perform set_config('app.location_command_management','on',true);
  select * into strict location from app.coach_training_locations where id=target
    and run_id=current_setting('app.current_run_id')::uuid and profile_id=current_setting('app.current_profile_id')::uuid;
  select jsonb_build_object('id',id,'updatedAt',updated_at) into primary_location from app.coach_training_locations
    where run_id=location.run_id and profile_id=location.profile_id and status='active' and is_primary;
  answer:=jsonb_build_object('state','committed','operationId',requested_operation,'action',args->>'action',
    'location',jsonb_build_object('id',location.id,'updatedAt',location.updated_at,'status',location.status,'primary',location.is_primary),
    'primary',primary_location);
  insert into app.coach_location_commands(operation_id,auth_user_id,run_id,profile_id,run_role,action,payload_digest,result)
    values(requested_operation,current_setting('app.current_auth_user_id')::uuid,location.run_id,location.profile_id,
      current_setting('app.current_run_role'),args->>'action',digest,answer);
  perform set_config('app.location_command_management',coalesce(previous_flag,''),true);
  return answer;
exception when others then
  perform set_config('app.location_command_management',coalesce(previous_flag,''),true);raise;
end $$;
alter function app.coach_location_command(uuid,jsonb) owner to app_owner;
revoke all on function app.current_coach_location_command(uuid,jsonb),app.coach_location_command(uuid,jsonb)
  from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker;
grant execute on function app.current_coach_location_command(uuid,jsonb),app.coach_location_command(uuid,jsonb) to app_runtime;
