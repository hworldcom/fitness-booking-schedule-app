-- MOV-340: duration-priced transcription shares the existing global EUR5 pool.
-- No audio/transcript, approved cost policy or provider activation is installed.
create table app.ai_audio_policies (
  operation_id uuid primary key,
  revision integer not null unique check(revision between 1 and 1000000),
  config jsonb not null check(jsonb_typeof(config)='object'),
  created_at timestamptz not null default clock_timestamp()
);
create table app.ai_audio_control (
  singleton boolean primary key default true check(singleton),
  policy_id uuid references app.ai_audio_policies(operation_id),
  revision integer not null default 0 check(revision between 0 and 1000000)
);
create table app.ai_audio_reservations (
  operation_id uuid primary key,
  authority_id uuid not null,
  policy_id uuid not null references app.ai_audio_policies(operation_id),
  text_policy_id uuid not null references app.ai_budget_policies(operation_id),
  environment text not null,
  auth_user_id uuid not null, profile_id uuid not null, run_id uuid not null, run_role text not null,
  audio_digest text not null check(audio_digest ~ '^[a-f0-9]{64}$'),
  duration_millis integer not null check(duration_millis between 100 and 30000),
  duration_limit_seconds integer not null check(duration_limit_seconds=60),
  period date not null references app.ai_budget_months(period),
  reserved_nanoeur bigint not null check(reserved_nanoeur between 1 and 5000000000),
  created_at timestamptz not null default clock_timestamp()
);
create table app.ai_audio_settlements (
  operation_id uuid primary key references app.ai_audio_reservations(operation_id),
  provider text not null, request_id text not null, usage jsonb not null,
  charged_nanoeur bigint not null check(charged_nanoeur between 0 and 5000000000),
  created_at timestamptz not null default clock_timestamp(),
  unique(provider,request_id)
);
create table app.ai_audio_unknowns (
  operation_id uuid not null references app.ai_audio_reservations(operation_id),
  reason text not null check(reason in ('usage-unverified','usage-exceeds-reservation','usage-reused')),
  created_at timestamptz not null default clock_timestamp(), primary key(operation_id,reason)
);
do $$ declare relation text; begin
  foreach relation in array array['ai_audio_policies','ai_audio_control','ai_audio_reservations','ai_audio_settlements','ai_audio_unknowns'] loop
    execute format('alter table app.%I owner to app_owner',relation);
    execute format('alter table app.%I enable row level security',relation);
    execute format('alter table app.%I force row level security',relation);
    execute format('revoke all on app.%I from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker',relation);
    execute format('create policy internal on app.%I to app_owner using(true) with check(true)',relation);
    if relation <> 'ai_audio_control' then
      execute format('create trigger immutable_history before update or delete on app.%I for each row execute function app.reject_ai_budget_history_change()',relation);
      execute format('create trigger immutable_truncate before truncate on app.%I for each statement execute function app.reject_ai_budget_history_change()',relation);
    end if;
  end loop;
end $$;
insert into app.ai_audio_control(singleton) values(true);

create function app.validate_ai_audio_policy(requested_config jsonb) returns void
language plpgsql set search_path='' as $$
declare key text; amount numeric; deadline timestamptz; parent jsonb; begin
  if requested_config='{"enabled":false}'::jsonb then return; end if;
  if requested_config is null or jsonb_typeof(requested_config)<>'object' or octet_length(requested_config::text)>4096
    or requested_config->'enabled' is distinct from 'true'::jsonb
    or requested_config-array['enabled','textPolicyId','provider','model','tier','currency','features','pricePerMinute','fixedNanoeur','validUntil','reviewReference']<>'{}'::jsonb
    or (select count(*) from jsonb_object_keys(requested_config))<>11 then
    raise exception 'invalid audio cost policy' using errcode='22023'; end if;
  foreach key in array array['textPolicyId','provider','model','tier','currency','features','validUntil','reviewReference'] loop
    if jsonb_typeof(requested_config->key) is distinct from 'string' or length(requested_config->>key) not between 2 and 160 or (requested_config->>key) ~ '[[:cntrl:]]' then
      raise exception 'invalid audio cost policy' using errcode='22023'; end if;
  end loop;
  if requested_config->>'textPolicyId' !~ '^[a-f0-9-]{36}$' or requested_config->>'provider' !~ '^[a-z][a-z0-9_-]{1,30}$'
    or requested_config->>'model' !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{1,99}$' or requested_config->>'tier'<>'standard'
    or requested_config->>'features'<>'transcription-duration' or requested_config->>'currency' not in ('USD','EUR')
    or requested_config->>'validUntil' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'unsupported audio cost basis' using errcode='22023'; end if;
  foreach key in array array['pricePerMinute','fixedNanoeur'] loop
    if jsonb_typeof(requested_config->key) is distinct from 'number' then raise exception 'invalid audio rate' using errcode='22023'; end if;
    amount:=(requested_config->>key)::numeric;
    if (key='pricePerMinute' and (amount<=0 or amount>1000 or scale(amount)>8))
      or (key='fixedNanoeur' and (amount<>trunc(amount) or amount not between 0 and 5000000000)) then
      raise exception 'invalid audio rate' using errcode='22023'; end if;
  end loop;
  select p.config into parent from app.ai_budget_policies p join app.ai_budget_control c on c.policy_id=p.operation_id
    where c.singleton and p.operation_id=(requested_config->>'textPolicyId')::uuid;
  deadline:=(requested_config->>'validUntil')::timestamptz;
  if parent is null or parent->'enabled'<>'true'::jsonb or parent->>'currency'<>requested_config->>'currency'
    or deadline<=clock_timestamp() or deadline>(parent->>'validUntil')::timestamptz then
    raise exception 'audio parent cost policy unavailable' using errcode='22023'; end if;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'invalid audio cost policy' using errcode='22023';
end $$;

create function app.set_ai_audio_policy(operation uuid,expected_revision integer,requested_config jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare control app.ai_audio_control; receipt app.ai_audio_policies; begin
  if operation is null or expected_revision is null or expected_revision not between 0 and 999999 then
    raise exception 'invalid audio cost command' using errcode='22023'; end if;
  perform 1 from app.ai_budget_control where singleton for update;
  select * into strict control from app.ai_audio_control where singleton for update;
  select * into receipt from app.ai_audio_policies where operation_id=operation;
  if found then
    if receipt.revision<>expected_revision+1 or receipt.config is distinct from requested_config then
      raise exception 'audio cost command changed' using errcode='40001'; end if;
    return jsonb_build_object('policyId',operation,'revision',receipt.revision);
  end if;
  if control.revision<>expected_revision then raise exception 'audio policy changed' using errcode='40001'; end if;
  perform app.validate_ai_audio_policy(requested_config);
  insert into app.ai_audio_policies(operation_id,revision,config) values(operation,expected_revision+1,requested_config);
  update app.ai_audio_control set policy_id=operation,revision=expected_revision+1 where singleton;
  return jsonb_build_object('policyId',operation,'revision',expected_revision+1);
end $$;

create function app.ai_audio_cost(audio_policy jsonb,text_policy jsonb,seconds numeric) returns numeric
language sql immutable strict set search_path='' as $$
  select ceil(ceil(seconds/60)*(audio_policy->>'pricePerMinute')::numeric
    *(text_policy->>'eurPerCurrencyUnit')::numeric*(text_policy->>'extrasMultiplierPpm')::numeric/1000000*1000000000)
    +(audio_policy->>'fixedNanoeur')::bigint;
$$;

create function app.ai_audio_policy_terms(requested_authority uuid,requested_policy uuid,requested_environment text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c app.ai_budget_control; policy jsonb; parent jsonb; begin
  select * into strict c from app.ai_budget_control where singleton;
  if requested_authority is null or requested_authority<>c.authority_id then raise exception 'AI budget authority unavailable' using errcode='42501'; end if;
  select p.config into policy from app.ai_audio_policies p join app.ai_audio_control ac on ac.policy_id=p.operation_id where p.operation_id=requested_policy;
  select config into parent from app.ai_budget_policies where operation_id=c.policy_id;
  if c.suspended or policy is null or policy->'enabled'<>'true'::jsonb or parent->'enabled'<>'true'::jsonb
    or policy->>'textPolicyId' is distinct from c.policy_id::text or parent->>'environment' is distinct from requested_environment
    or (policy->>'validUntil')::timestamptz<=clock_timestamp() or (parent->>'validUntil')::timestamptz<=clock_timestamp() then return null; end if;
  return jsonb_build_object('provider',policy->>'provider','model',policy->>'model','tier',policy->>'tier','currency',policy->>'currency',
    'features',policy->>'features','pricePerMinute',policy->>'pricePerMinute','fixedNanoeur',policy->>'fixedNanoeur',
    'eurPerCurrencyUnit',parent->>'eurPerCurrencyUnit','extrasMultiplierPpm',parent->>'extrasMultiplierPpm','validUntil',policy->>'validUntil');
end $$;

create function app.reserve_ai_audio_budget(operation uuid,requested_authority uuid,requested_policy uuid,
  requested_environment text,audio_digest text,duration_millis integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c app.ai_budget_control; selected app.ai_audio_reservations; policy jsonb; parent jsonb;
  month app.ai_budget_months; current_period date; cost numeric; begin
  if not app.authorized_actor_context_valid(null,null,null) then raise exception 'audio actor unavailable' using errcode='42501'; end if;
  if operation is null or requested_authority is null or requested_policy is null or requested_environment is null
    or audio_digest is null or audio_digest !~ '^[a-f0-9]{64}$' or duration_millis is null or duration_millis not between 100 and 30000 then
    raise exception 'invalid audio reservation' using errcode='22023'; end if;
  select * into strict c from app.ai_budget_control where singleton for update;
  if c.authority_id<>requested_authority then raise exception 'AI budget authority unavailable' using errcode='42501'; end if;
  if exists(select 1 from app.ai_budget_reservations r where r.operation_id=operation) then raise exception 'AI operation already used for text' using errcode='40001'; end if;
  select * into selected from app.ai_audio_reservations r where r.operation_id=operation;
  if found then
    if selected.authority_id<>requested_authority or selected.policy_id<>requested_policy or selected.environment<>requested_environment
      or selected.audio_digest<>audio_digest or selected.duration_millis<>duration_millis
      or selected.auth_user_id<>current_setting('app.current_auth_user_id')::uuid
      or selected.profile_id<>current_setting('app.current_profile_id')::uuid or selected.run_id<>current_setting('app.current_run_id')::uuid
      or selected.run_role<>current_setting('app.current_run_role') then raise exception 'audio reservation changed' using errcode='40001'; end if;
    return jsonb_build_object('operationId',operation,'sendAllowed',false,'reservedNanoeur',selected.reserved_nanoeur::text);
  end if;
  if not (app.current_premium_ai_access()->>'premium')::boolean then raise exception 'premium AI access unavailable' using errcode='42501'; end if;
  if app.ai_audio_policy_terms(requested_authority,requested_policy,requested_environment) is null then
    return jsonb_build_object('operationId',operation,'sendAllowed',false,'state','unavailable'); end if;
  select config into strict policy from app.ai_audio_policies where operation_id=requested_policy;
  select config into strict parent from app.ai_budget_policies where operation_id=c.policy_id;
  current_period:=app.ai_budget_period(clock_timestamp()); cost:=app.ai_audio_cost(policy,parent,60);
  if cost+(parent->>'monthlyOverheadNanoeur')::bigint>5000000000 then return jsonb_build_object('operationId',operation,'sendAllowed',false,'state','exhausted'); end if;
  insert into app.ai_budget_months(period) values(current_period) on conflict do nothing;
  select * into strict month from app.ai_budget_months where period=current_period for update;
  if month.spent_nanoeur+month.reserved_nanoeur+greatest(month.overhead_nanoeur,(parent->>'monthlyOverheadNanoeur')::bigint)+cost>5000000000 then
    return jsonb_build_object('operationId',operation,'sendAllowed',false,'state','exhausted'); end if;
  update app.ai_budget_months set reserved_nanoeur=reserved_nanoeur+cost,
    overhead_nanoeur=greatest(overhead_nanoeur,(parent->>'monthlyOverheadNanoeur')::bigint) where period=current_period;
  insert into app.ai_audio_reservations(operation_id,authority_id,policy_id,text_policy_id,environment,auth_user_id,profile_id,run_id,run_role,
    audio_digest,duration_millis,duration_limit_seconds,period,reserved_nanoeur)
    values(operation,requested_authority,requested_policy,c.policy_id,requested_environment,current_setting('app.current_auth_user_id')::uuid,
      current_setting('app.current_profile_id')::uuid,current_setting('app.current_run_id')::uuid,current_setting('app.current_run_role'),audio_digest,duration_millis,60,current_period,cost::bigint);
  return jsonb_build_object('operationId',operation,'state','reserved','sendAllowed',true,'reservedNanoeur',cost::text);
end $$;

create function app.settle_ai_audio_budget(operation uuid,requested_authority uuid,final_usage jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c app.ai_budget_control; selected app.ai_audio_reservations; receipt app.ai_audio_settlements; policy jsonb; parent jsonb;
  reason text:='usage-unverified'; seconds numeric; cost bigint; begin
  select * into strict c from app.ai_budget_control where singleton for update;
  if requested_authority is null or c.authority_id<>requested_authority then raise exception 'AI budget authority unavailable' using errcode='42501'; end if;
  select * into selected from app.ai_audio_reservations where operation_id=operation;
  if not found then raise exception 'audio reservation unavailable' using errcode='22023'; end if;
  select * into receipt from app.ai_audio_settlements where operation_id=operation;
  if found then
    if receipt.usage is distinct from final_usage then raise exception 'audio settlement changed' using errcode='40001'; end if;
    return jsonb_build_object('operationId',operation,'state','settled','chargedNanoeur',receipt.charged_nanoeur::text);
  end if;
  select config into strict policy from app.ai_audio_policies where operation_id=selected.policy_id;
  select config into strict parent from app.ai_budget_policies where operation_id=selected.text_policy_id;
  if final_usage is not null and jsonb_typeof(final_usage)='object' and octet_length(final_usage::text)<=1024
    and final_usage-array['final','provider','model','tier','currency','features','requestId','seconds']='{}'::jsonb
    and (select count(*) from jsonb_object_keys(final_usage))=8 and final_usage->'final'='true'::jsonb
    and final_usage->>'provider'=policy->>'provider' and final_usage->>'model'=policy->>'model'
    and final_usage->>'tier'=policy->>'tier' and final_usage->>'currency'=policy->>'currency' and final_usage->>'features'=policy->>'features'
    and jsonb_typeof(final_usage->'requestId')='string' and final_usage->>'requestId' ~ '^[A-Za-z0-9._:-]{1,120}$'
    and jsonb_typeof(final_usage->'seconds')='number' then
    seconds:=(final_usage->>'seconds')::numeric;
    if seconds>selected.duration_limit_seconds then
      reason:='usage-exceeds-reservation'; update app.ai_budget_control set suspended=true where singleton;
    elsif seconds>0 and scale(seconds)<=6 then
      if exists(select 1 from app.ai_audio_settlements where provider=policy->>'provider' and request_id=final_usage->>'requestId')
        or exists(select 1 from app.ai_budget_settlements where provider=policy->>'provider' and request_id=final_usage->>'requestId') then reason:='usage-reused';
      else
        cost:=app.ai_audio_cost(policy,parent,seconds)::bigint;
        perform 1 from app.ai_budget_months where period=selected.period for update;
        update app.ai_budget_months set reserved_nanoeur=reserved_nanoeur-selected.reserved_nanoeur,spent_nanoeur=spent_nanoeur+cost where period=selected.period;
        insert into app.ai_audio_settlements(operation_id,provider,request_id,usage,charged_nanoeur) values(operation,policy->>'provider',final_usage->>'requestId',final_usage,cost);
        return jsonb_build_object('operationId',operation,'state','settled','chargedNanoeur',cost::text);
      end if;
    end if;
  end if;
  insert into app.ai_audio_unknowns(operation_id,reason) values(operation,reason) on conflict do nothing;
  return jsonb_build_object('operationId',operation,'state','unknown','reason',reason);
end $$;

-- Both legacy text routines already hold the global control lock. Add only
-- cross-family replay checks, preserving their identity, owner, ACL and body.
do $$ declare definition text; anchor text; begin
  select pg_get_functiondef('app.reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint)'::regprocedure) into strict definition;
  anchor:='  select * into selected from app.ai_budget_reservations where operation_id = operation;';
  if position(anchor in definition)=0 or position('ai_audio_reservations' in definition)>0 then raise exception 'unexpected text reservation definition'; end if;
  execute replace(definition,anchor,'  if exists(select 1 from app.ai_audio_reservations where operation_id=operation) then raise exception ''AI operation already used for audio'' using errcode=''40001''; end if;'||chr(10)||anchor);
  select pg_get_functiondef('app.settle_ai_budget(uuid,uuid,jsonb)'::regprocedure) into strict definition;
  anchor:='elsif exists(select 1 from app.ai_budget_settlements where provider = policy->>''provider'' and request_id = final_usage->>''requestId'') then';
  if position(anchor in definition)=0 or position('ai_audio_settlements' in definition)>0 then raise exception 'unexpected text settlement definition'; end if;
  execute replace(definition,anchor,'elsif exists(select 1 from app.ai_audio_settlements where provider = policy->>''provider'' and request_id = final_usage->>''requestId'') or exists(select 1 from app.ai_budget_settlements where provider = policy->>''provider'' and request_id = final_usage->>''requestId'') then');
end $$;

do $$ declare signature text; begin
  foreach signature in array array['validate_ai_audio_policy(jsonb)','set_ai_audio_policy(uuid,integer,jsonb)',
    'ai_audio_cost(jsonb,jsonb,numeric)','ai_audio_policy_terms(uuid,uuid,text)',
    'reserve_ai_audio_budget(uuid,uuid,uuid,text,text,integer)','settle_ai_audio_budget(uuid,uuid,jsonb)'] loop
    execute 'alter function app.'||signature||' owner to app_owner';
    execute 'revoke all on function app.'||signature||' from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker';
  end loop;
end $$;
grant execute on function app.ai_audio_policy_terms(uuid,uuid,text),app.reserve_ai_audio_budget(uuid,uuid,uuid,text,text,integer),app.settle_ai_audio_budget(uuid,uuid,jsonb) to app_ai_budget_worker;
