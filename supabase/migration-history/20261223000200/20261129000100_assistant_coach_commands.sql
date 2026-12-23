-- MOV-322: domain command recovery, never conversation storage.
create table app.assistant_coach_commands (
  operation_id uuid primary key check(operation_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  auth_user_id uuid not null, run_id uuid not null, profile_id uuid not null,
  run_role text not null check(run_role in('member','operator')),
  family text not null check(family in('availability','session-types','locations','external-athletes','invitations','retired')),
  intent_digest text not null check(intent_digest ~ '^[a-f0-9]{64}$'),
  summary text not null check(length(summary) between 10 and 2048 and summary !~ '[[:cntrl:]]'),
  payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=131072),
  state text not null default 'pending' check(state in('pending','terminal')),
  result jsonb, acknowledged boolean not null default false,
  created_at timestamptz not null default statement_timestamp(),
  check((state='pending' and result is null and not acknowledged) or
    (state='terminal' and jsonb_typeof(result)='object' and octet_length(result::text)<=8192))
);
-- No cascading identity keys or pruning: old operation IDs remain retired.
create unique index assistant_coach_one_unresolved on app.assistant_coach_commands(run_id,profile_id) where not acknowledged;
alter table app.assistant_coach_commands owner to app_owner;
alter table app.assistant_coach_commands enable row level security;
alter table app.assistant_coach_commands force row level security;
create policy owner_internal on app.assistant_coach_commands to app_owner using(true) with check(true);
revoke all on app.assistant_coach_commands from public,anon,authenticated,service_role,app_runtime,
  app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker;

create function app.guard_assistant_coach_command() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op<>'UPDATE' then raise exception 'assistant command history is retained' using errcode='P0001';end if;
  if (to_jsonb(new)-array['state','result','acknowledged']) is distinct from (to_jsonb(old)-array['state','result','acknowledged'])
    or old.acknowledged or (old.state='terminal' and (new.state<>old.state or new.result is distinct from old.result))
    or (old.state='pending' and new.state<>'terminal') then
    raise exception 'assistant command history is immutable' using errcode='P0001';end if;
  return new;
end $$;
alter function app.guard_assistant_coach_command() owner to app_owner;
revoke all on function app.guard_assistant_coach_command() from public;
create trigger immutable_assistant_command before update or delete on app.assistant_coach_commands
  for each row execute function app.guard_assistant_coach_command();
create trigger immutable_assistant_command_truncate before truncate on app.assistant_coach_commands
  for each statement execute function app.guard_assistant_coach_command();

-- app_owner intentionally has no schema-wide extension access. Only this fixed,
-- owner-private helper can generate a token; it reads no application/Auth data.
create function app.assistant_invitation_token() returns text language sql volatile security definer set search_path='' as $$
  select rtrim(translate(encode(extensions.gen_random_bytes(32),'base64'),'+/','-_'),'=')
$$;
alter function app.assistant_invitation_token() owner to postgres;
revoke all on function app.assistant_invitation_token() from public,anon,authenticated,service_role,app_runtime,
  app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker;
grant execute on function app.assistant_invitation_token() to app_owner;

create function app.assistant_coach_command(mode text,operation uuid,family text,args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare prior app.assistant_coach_commands;other app.assistant_coach_commands;command jsonb;answer jsonb;raw jsonb;
  item jsonb;allowed text[];kind text;target text;revision jsonb;flags text;coach app.coach_profiles;
begin
  -- This uses the established actor/coaching/scheduling lock order. Every mode,
  -- including historical verification, checks current capability and premium.
  perform app.lock_owned_coach_location_commands();
  if (app.current_premium_ai_access()->>'premium')::boolean is distinct from true then
    raise exception 'assistant access unavailable' using errcode='42501';end if;
  flags:=current_setting('app.location_command_management',true);
  perform set_config('app.location_command_management','on',true);
  select * into strict coach from app.coach_profiles where run_id=current_setting('app.current_run_id')::uuid
    and profile_id=current_setting('app.current_profile_id')::uuid;
  if not coach.is_demo and not exists(select 1 from app.coach_applications where profile_id=coach.profile_id and status='approved') then
    raise exception 'assistant coaching unavailable' using errcode='42501';end if;
  perform set_config('app.location_command_management',coalesce(flags,''),true);
  if mode is null or mode not in('bind','execute','verify','pending','ack','discard') then
    raise exception 'invalid assistant mode' using errcode='22023';end if;
  if mode='pending' then
    if operation is not null or family is not null or args is not null then raise exception 'invalid pending read' using errcode='22023';end if;
    select * into prior from app.assistant_coach_commands where run_id=coach.run_id and profile_id=coach.profile_id and not acknowledged for update;
  else
    if operation is null or operation::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'invalid assistant operation' using errcode='22023';end if;
    select * into prior from app.assistant_coach_commands where operation_id=operation for update;
  end if;
  if prior.operation_id is not null and (prior.auth_user_id<>current_setting('app.current_auth_user_id')::uuid
    or prior.run_id<>coach.run_id or prior.profile_id<>coach.profile_id or prior.run_role<>current_setting('app.current_run_role')) then
    raise exception 'assistant command unavailable' using errcode='42501';end if;
  if mode='bind' then
    if family is null or family not in('availability','session-types','locations','external-athletes','invitations')
      or jsonb_typeof(args) is distinct from 'object' or args-array['intentDigest','command','summary']<>'{}'::jsonb
      or jsonb_typeof(args->'summary') is distinct from 'string' or length(args->>'summary') not between 10 and 2048 or (args->>'summary') ~ '[[:cntrl:]]'
      or jsonb_typeof(args->'intentDigest') is distinct from 'string' or (args->>'intentDigest') !~ '^[a-f0-9]{64}$'
      or jsonb_typeof(args->'command') is distinct from 'object' or octet_length(args::text)>132000 then
      raise exception 'invalid assistant binding' using errcode='22023';end if;
    command:=args->'command';kind:=command->>'action';
    if family='availability' then
      allowed:=array['operationId','expectedRevision','kind','hours','dates'];
      if command->>'kind' not in('weekly','dates') or command->>'kind' is null or command->>'operationId' is distinct from operation::text then
        raise exception 'invalid assistant availability' using errcode='22023';end if;
    elsif family='session-types' then
      allowed:=array['action','id','expectedRevision','format','name','description','color','durationMinutes','defaultLocationId','bookable'];
      if kind is null or kind not in('save','archive','restore','defaults') then raise exception 'invalid assistant type action' using errcode='22023';end if;
    elsif family='locations' then
      allowed:=array['action','publicName','gymId','publicLocationLabel','latitude','longitude','locationSource','locationProvider','locationId','expectedUpdatedAt','primaryLocationId','primaryUpdatedAt','replacementId','replacementUpdatedAt'];
      perform app.coach_location_payload_digest(command);
    elsif family='external-athletes' then
      allowed:=array['action','operationId','id','revision','name','email'];
      if kind is null or kind not in('create','update') or command->>'operationId' is distinct from operation::text then raise exception 'invalid assistant contact action' using errcode='22023';end if;
    else
      allowed:=array['action','operationId','externalClientId','clientRevision','expectedInvitationId','expectedRevision'];
      if kind is null or kind not in('send','resend','revoke') or command->>'operationId' is distinct from operation::text then raise exception 'invalid assistant invitation action' using errcode='22023';end if;
    end if;
    if command-allowed<>'{}'::jsonb then raise exception 'invalid assistant command fields' using errcode='22023';end if;
    if prior.operation_id is not null then
      if prior.family<>family or prior.intent_digest<>args->>'intentDigest' or prior.payload<>command or prior.summary<>args->>'summary' then
        raise exception 'assistant command changed' using errcode='P0001';end if;
    else
      select * into other from app.assistant_coach_commands where run_id=coach.run_id and profile_id=coach.profile_id and not acknowledged;
      if other.operation_id is not null then return jsonb_build_object('state','conflict','operationId',operation,
        'data',jsonb_build_object('message','Resolve the outstanding change before making another one.','href','/coach'));end if;
      insert into app.assistant_coach_commands(operation_id,auth_user_id,run_id,profile_id,run_role,family,intent_digest,summary,payload)
        values(operation,current_setting('app.current_auth_user_id')::uuid,coach.run_id,coach.profile_id,current_setting('app.current_run_role'),family,args->>'intentDigest',args->>'summary',command);
      return null;
    end if;
  elsif args is not null or family is not null then
    if mode<>'verify' or jsonb_typeof(args) is distinct from 'object' or args-array['intentDigest']<>'{}'::jsonb
      or jsonb_typeof(args->'intentDigest') is distinct from 'string' or (args->>'intentDigest') !~ '^[a-f0-9]{64}$'
      or (prior.operation_id is not null and (prior.family is distinct from family or prior.intent_digest is distinct from args->>'intentDigest')) then
      raise exception 'assistant command changed' using errcode='P0001';end if;
  end if;
  if prior.operation_id is null then
    if mode='discard' then
      answer:=jsonb_build_object('state','rejected','operationId',operation,'data',jsonb_build_object('message','This operation was retired before application.','href','/coach'));
      insert into app.assistant_coach_commands(operation_id,auth_user_id,run_id,profile_id,run_role,family,intent_digest,summary,payload,state,result,acknowledged)
        values(operation,current_setting('app.current_auth_user_id')::uuid,coach.run_id,coach.profile_id,current_setting('app.current_run_role'),'retired',repeat('0',64),'Retired before application.','{}'::jsonb,'terminal',answer,true);
      return answer;
    end if;
    return null;
  end if;
  if mode='ack' then
    if prior.state='pending' then return jsonb_build_object('state','unknown','operationId',prior.operation_id);end if;
    if not prior.acknowledged then update app.assistant_coach_commands set acknowledged=true where operation_id=prior.operation_id;end if;
  elsif mode='discard' and prior.state='pending' then
    answer:=jsonb_build_object('state','rejected','operationId',prior.operation_id,'data',jsonb_build_object('message','This pending change was discarded before application.','href','/coach'));
    update app.assistant_coach_commands set state='terminal',result=answer,acknowledged=true where operation_id=prior.operation_id;
    return answer;
  elsif mode='execute' and prior.state='pending' then
    command:=prior.payload;
    begin
      if prior.family='availability' then
        if coach.visibility<>'visible' or coach.timezone<>'Europe/Berlin' then raise exception 'assistant availability unavailable' using errcode='42501';end if;
        raw:=app.save_owned_effective_coach_availability(command);
        if raw->>'outcome'='conflict' then answer:=jsonb_build_object('state','conflict','operationId',prior.operation_id);
        elsif raw->>'outcome'='saved' then
          answer:=jsonb_build_object('state','committed','operationId',prior.operation_id,'target','availability','revision',raw->'revision',
            'data',jsonb_build_object('message','Working hours saved. Confirmed sessions are retained.','closedRequestCount',raw->'closedRequestCount','retainedSessionCount',jsonb_array_length(raw->'retainedSessions'),'href','/coach'));
        else raise exception 'invalid canonical availability result' using errcode='XX000';end if;
      elsif prior.family='session-types' then
        raw:=app.mutate_owned_coach_session_type(prior.operation_id,command);
        item:=raw->0;target:='session-type:'||(item->>'id');revision:=item->'revision';
        answer:=jsonb_build_object('state','committed','operationId',prior.operation_id,'target',target,'revision',revision,
          'data',jsonb_build_object('message','Session types saved. Existing bookings retain their terms.','types',raw,'href','/coach/session-types'));
      elsif prior.family='locations' then
        raw:=app.coach_location_command(prior.operation_id,command);
        if raw->>'state' is distinct from 'committed' or raw->>'operationId' is distinct from prior.operation_id::text then
          raise exception 'invalid canonical location result' using errcode='XX000';end if;
        answer:=jsonb_build_object('state','committed','operationId',prior.operation_id,'target','location:'||(raw->'location'->>'id'),'revision',raw->'location'->'updatedAt',
          'data',jsonb_build_object('message','Location change saved. Existing booked venue snapshots are retained.','location',raw->'location','primary',raw->'primary','href','/profile/coach'));
      elsif prior.family='external-athletes' then
        raw:=app.external_clients(command->>'action',command-'action');item:=raw->'client';
        answer:=jsonb_build_object('state','committed','operationId',prior.operation_id,'target','external-athlete:'||(item->>'id'),'revision',item->'revision',
          'data',jsonb_build_object('message','External athlete saved. No account was created.','href','/coach/athletes/external'));
      else
        raw:=app.manage_client_invitation(command->>'action',command-'action',case when command->>'action'='revoke' then null else app.assistant_invitation_token() end);
        item:=raw->'invitation';
        answer:=jsonb_build_object('state','committed','operationId',prior.operation_id,'target','invitation:'||(item->>'id'),'revision',item->'revision',
          'data',jsonb_build_object('message',case when command->>'action'='revoke' then 'Invitation revoked.' else 'Invitation queued. Delivery and recipient acceptance are separate.' end,'invitation',item,'href','/coach/athletes/external'));
      end if;
      if answer->>'state'='committed' then answer:=jsonb_set(answer,'{data,summary}',to_jsonb(prior.summary));end if;
      if answer is null or answer->>'state' is null or octet_length(answer::text)>8192
        or (answer->>'state'='committed' and (answer->>'target' is null or answer->'revision' is null or answer->'revision'='null'::jsonb)) then
        raise exception 'invalid assistant outcome' using errcode='XX000';end if;
    exception when sqlstate '42501' then answer:=jsonb_build_object('state','denied','operationId',prior.operation_id);
      when sqlstate 'P0001' or sqlstate '23505' or sqlstate '23P01' then answer:=jsonb_build_object('state','conflict','operationId',prior.operation_id);
      when sqlstate '22023' or sqlstate '23514' or sqlstate '23502' or sqlstate '22P02' or sqlstate '22007' or sqlstate '22008' or sqlstate '23503' then
        answer:=jsonb_build_object('state','rejected','operationId',prior.operation_id);
    end;
    update app.assistant_coach_commands set state='terminal',result=answer where operation_id=prior.operation_id;
    return answer;
  end if;
  if prior.state='terminal' then return prior.result;end if;
  if mode='bind' then return null;end if;
  return jsonb_build_object('state','unknown','operationId',prior.operation_id,'data',jsonb_build_object('message',prior.summary,'href','/coach'));
exception when others then
  perform set_config('app.location_command_management',coalesce(flags,''),true);raise;
end $$;
alter function app.assistant_coach_command(text,uuid,text,jsonb) owner to app_owner;
revoke all on function app.assistant_coach_command(text,uuid,text,jsonb) from public,anon,authenticated,service_role,
  app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker;
grant execute on function app.assistant_coach_command(text,uuid,text,jsonb) to app_runtime;
