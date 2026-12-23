-- MOV-316: one disabled-by-default budget authority; no provider/account activation.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'app_ai_budget_worker') then
    create role app_ai_budget_worker nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
  if exists (select 1 from pg_roles where rolname = 'app_ai_budget_worker'
    and (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls))
    or exists (select 1 from pg_auth_members where member = 'app_ai_budget_worker'::regrole) then
    raise exception 'unsafe AI budget role' using errcode = '42501';
  end if;
end $$;
grant usage on schema app to app_ai_budget_worker;

create table app.ai_budget_policies (
  operation_id uuid primary key,
  revision integer not null unique check (revision between 1 and 1000000),
  config jsonb not null check (jsonb_typeof(config) = 'object'),
  created_at timestamptz not null default clock_timestamp()
);
create table app.ai_budget_control (
  singleton boolean primary key default true check (singleton),
  authority_id uuid not null unique default gen_random_uuid(),
  policy_id uuid references app.ai_budget_policies(operation_id),
  revision integer not null default 0 check (revision between 0 and 1000000),
  suspended boolean not null default false
);
create table app.ai_budget_months (
  period date primary key check (extract(day from period) = 1),
  spent_nanoeur bigint not null default 0 check (spent_nanoeur >= 0),
  reserved_nanoeur bigint not null default 0 check (reserved_nanoeur >= 0),
  overhead_nanoeur bigint not null default 0 check (overhead_nanoeur >= 0),
  check (spent_nanoeur::numeric + reserved_nanoeur + overhead_nanoeur <= 5000000000)
);
-- No identity foreign keys: deleting an account cannot erase charge/replay evidence.
create table app.ai_budget_reservations (
  operation_id uuid primary key,
  authority_id uuid not null,
  policy_id uuid not null references app.ai_budget_policies(operation_id),
  environment text not null,
  auth_user_id uuid not null,
  profile_id uuid not null,
  run_id uuid not null,
  period date not null references app.ai_budget_months(period),
  input_limit bigint not null check (input_limit between 0 and 1000000),
  output_limit bigint not null check (output_limit between 1 and 1000000),
  reserved_nanoeur bigint not null check (reserved_nanoeur between 1 and 5000000000),
  created_at timestamptz not null default clock_timestamp()
);
create table app.ai_budget_settlements (
  operation_id uuid primary key references app.ai_budget_reservations(operation_id),
  provider text not null,
  request_id text not null,
  usage jsonb not null,
  charged_nanoeur bigint not null check (charged_nanoeur between 0 and 5000000000),
  created_at timestamptz not null default clock_timestamp(),
  unique (provider, request_id)
);
create table app.ai_budget_unknowns (
  operation_id uuid not null references app.ai_budget_reservations(operation_id),
  reason text not null check (reason in ('usage-unverified','usage-exceeds-reservation','usage-reused')),
  created_at timestamptz not null default clock_timestamp(),
  primary key (operation_id, reason)
);
do $$ declare relation text; begin
  foreach relation in array array['ai_budget_policies','ai_budget_control','ai_budget_months',
    'ai_budget_reservations','ai_budget_settlements','ai_budget_unknowns'] loop
    execute format('alter table app.%I owner to app_owner', relation);
    execute format('alter table app.%I enable row level security', relation);
    execute format('alter table app.%I force row level security', relation);
    execute format('revoke all on app.%I from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker', relation);
    execute format('create policy internal on app.%I to app_owner using (true) with check (true)', relation);
  end loop;
end $$;
insert into app.ai_budget_control(singleton) values (true);

create function app.reject_ai_budget_history_change() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception 'AI budget history is immutable' using errcode = 'P0001'; end $$;
do $$ declare relation text; begin
  foreach relation in array array['ai_budget_policies','ai_budget_reservations','ai_budget_settlements','ai_budget_unknowns'] loop
    execute format('create trigger immutable_history before update or delete on app.%I for each row execute function app.reject_ai_budget_history_change()', relation);
    execute format('create trigger immutable_truncate before truncate on app.%I for each statement execute function app.reject_ai_budget_history_change()', relation);
  end loop;
end $$;

create function app.ai_budget_period(at_time timestamptz) returns date
language sql immutable strict set search_path = '' as $$
  select date_trunc('month', at_time at time zone 'Europe/Berlin')::date;
$$;

create function app.validate_ai_budget_policy(config jsonb) returns void
language plpgsql set search_path = '' as $$
declare key text; amount numeric; deadline timestamptz;
begin
  if config is null or jsonb_typeof(config) <> 'object' or octet_length(config::text) > 8192
    or jsonb_typeof(config->'enabled') is distinct from 'boolean' then
    raise exception 'invalid AI budget policy' using errcode = '22023';
  end if;
  if config = '{"enabled":false}'::jsonb then return; end if;
  if config->>'enabled' <> 'true' or config - array['enabled','environment','provider','model','tier','currency','features',
    'inputPerMillion','outputPerMillion','eurPerCurrencyUnit','extrasMultiplierPpm','fixedNanoeur','monthlyOverheadNanoeur',
    'validUntil','reviewReference','fxReference','extrasReference','fundingReference','topologyReference'] <> '{}'::jsonb
    or (select count(*) from jsonb_object_keys(config)) <> 19 then
    raise exception 'invalid AI budget policy' using errcode = '22023';
  end if;
  foreach key in array array['environment','provider','model','tier','currency','features','validUntil',
    'reviewReference','fxReference','extrasReference','fundingReference','topologyReference'] loop
    if jsonb_typeof(config->key) is distinct from 'string' or length(config->>key) not between 2 and 160
      or (config->>key) ~ '[[:cntrl:]]' then
      raise exception 'invalid AI budget policy' using errcode = '22023';
    end if;
  end loop;
  if config->>'environment' !~ '^[a-z][a-z0-9-]{1,39}$'
    or config->>'provider' !~ '^[a-z][a-z0-9_-]{1,30}$'
    or config->>'model' !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{1,99}$'
    or config->>'tier' <> 'standard' or config->>'currency' not in ('EUR','USD')
    or config->>'features' <> 'text-tokens'
    or config->>'validUntil' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'unsupported AI budget basis' using errcode = '22023';
  end if;
  foreach key in array array['inputPerMillion','outputPerMillion','eurPerCurrencyUnit',
    'extrasMultiplierPpm','fixedNanoeur','monthlyOverheadNanoeur'] loop
    if jsonb_typeof(config->key) is distinct from 'number' then
      raise exception 'invalid AI budget rate' using errcode = '22023';
    end if;
    amount := (config->>key)::numeric;
    if (key in ('inputPerMillion','outputPerMillion') and (amount <= 0 or amount > 1000000 or scale(amount) > 8))
      or (key = 'eurPerCurrencyUnit' and (amount <= 0 or amount > 1000 or scale(amount) > 12))
      or (key = 'extrasMultiplierPpm' and (amount <> trunc(amount) or amount not between 1000000 and 10000000))
      or (key in ('fixedNanoeur','monthlyOverheadNanoeur') and (amount <> trunc(amount) or amount not between 0 and 5000000000)) then
      raise exception 'invalid AI budget rate' using errcode = '22023';
    end if;
  end loop;
  if config->>'currency' = 'EUR' and (config->>'eurPerCurrencyUnit')::numeric <> 1 then
    raise exception 'invalid EUR conversion' using errcode = '22023';
  end if;
  deadline := (config->>'validUntil')::timestamptz;
  if deadline <= clock_timestamp() or deadline > clock_timestamp() + interval '24 hours' then
    raise exception 'unverified AI budget validity' using errcode = '22023';
  end if;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'invalid AI budget validity' using errcode = '22023';
end $$;

create function app.ai_budget_cost(config jsonb, input_tokens bigint, output_tokens bigint) returns numeric
language sql immutable strict set search_path = '' as $$
  select ceil((input_tokens * (config->>'inputPerMillion')::numeric
    + output_tokens * (config->>'outputPerMillion')::numeric) / 1000000
    * (config->>'eurPerCurrencyUnit')::numeric * (config->>'extrasMultiplierPpm')::numeric
    / 1000000 * 1000000000) + (config->>'fixedNanoeur')::bigint;
$$;

create function app.set_ai_budget_policy(operation uuid, expected_revision integer, requested_config jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare control app.ai_budget_control; receipt app.ai_budget_policies;
  current_period date; month app.ai_budget_months; overhead bigint;
begin
  if operation is null or expected_revision is null or expected_revision not between 0 and 999999
    or requested_config is null or jsonb_typeof(requested_config) <> 'object' then
    raise exception 'invalid AI budget command' using errcode = '22023';
  end if;
  select * into strict control from app.ai_budget_control where singleton for update;
  select * into receipt from app.ai_budget_policies where operation_id = operation;
  if found then
    if receipt.revision <> expected_revision + 1 or receipt.config <> requested_config then
      raise exception 'AI budget command changed' using errcode = '40001';
    end if;
    return jsonb_build_object('policyId',operation,'revision',receipt.revision);
  end if;
  if control.revision <> expected_revision then
    raise exception 'AI budget policy changed' using errcode = '40001';
  end if;
  perform app.validate_ai_budget_policy(requested_config);
  -- Fixed monthly charges are held at enablement, even before the first request.
  -- Disabling or replacing a policy cannot erase already committed overhead.
  if requested_config->>'enabled' = 'true' then
    current_period := app.ai_budget_period(clock_timestamp());
    insert into app.ai_budget_months(period) values(current_period) on conflict do nothing;
    select * into strict month from app.ai_budget_months where period = current_period for update;
    overhead := greatest(month.overhead_nanoeur,(requested_config->>'monthlyOverheadNanoeur')::bigint);
    if month.spent_nanoeur + month.reserved_nanoeur + overhead > 5000000000 then
      raise exception 'AI budget overhead exceeds allowance' using errcode = '22023';
    end if;
    update app.ai_budget_months set overhead_nanoeur = overhead where period = current_period;
  end if;
  insert into app.ai_budget_policies(operation_id, revision, config) values(operation, expected_revision + 1, requested_config);
  update app.ai_budget_control set policy_id = operation, revision = expected_revision + 1 where singleton;
  -- A bound-overrun suspension is deliberately latched: publishing policy cannot clear it.
  return jsonb_build_object('policyId',operation,'revision',expected_revision + 1);
end $$;

create function app.reserve_ai_budget(operation uuid, requested_authority uuid, requested_policy uuid,
  requested_environment text, input_token_limit bigint, output_token_limit bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare control app.ai_budget_control; selected app.ai_budget_reservations; policy jsonb;
  month app.ai_budget_months; current_period date; cost numeric; overhead bigint;
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'AI budget actor unavailable' using errcode = '42501';
  end if;
  if operation is null or requested_authority is null or requested_policy is null or requested_environment is null
    or input_token_limit is null or input_token_limit not between 0 and 1000000
    or output_token_limit is null or output_token_limit not between 1 and 1000000 then
    raise exception 'invalid AI budget reservation' using errcode = '22023';
  end if;
  -- All mutation paths use control -> identity (admission only) -> month locks.
  select * into strict control from app.ai_budget_control where singleton for update;
  if requested_authority <> control.authority_id then
    raise exception 'AI budget authority unavailable' using errcode = '42501';
  end if;
  select * into selected from app.ai_budget_reservations where operation_id = operation;
  if found then
    if selected.auth_user_id <> current_setting('app.current_auth_user_id')::uuid
      or selected.profile_id <> current_setting('app.current_profile_id')::uuid
      or selected.run_id <> current_setting('app.current_run_id')::uuid
      or selected.policy_id <> requested_policy or selected.environment <> requested_environment
      or selected.input_limit <> input_token_limit or selected.output_limit <> output_token_limit then
      raise exception 'AI budget reservation changed' using errcode = '40001';
    end if;
    -- Recovery is never permission to send another paid request.
    return jsonb_build_object('operationId',operation,'sendAllowed',false,'reservedNanoeur',selected.reserved_nanoeur::text);
  end if;
  if not (app.current_premium_ai_access()->>'premium')::boolean then
    raise exception 'premium AI access unavailable' using errcode = '42501';
  end if;
  select config into policy from app.ai_budget_policies where operation_id = control.policy_id;
  if control.suspended or policy is null or policy->>'enabled' <> 'true' or requested_policy <> control.policy_id
    or policy->>'environment' <> requested_environment or (policy->>'validUntil')::timestamptz <= clock_timestamp() then
    return jsonb_build_object('operationId',operation,'sendAllowed',false,'state','unavailable');
  end if;
  current_period := app.ai_budget_period(clock_timestamp());
  cost := app.ai_budget_cost(policy,input_token_limit,output_token_limit);
  overhead := (policy->>'monthlyOverheadNanoeur')::bigint;
  if cost > 5000000000 or cost + overhead > 5000000000 then
    return jsonb_build_object('operationId',operation,'sendAllowed',false,'state','exhausted');
  end if;
  insert into app.ai_budget_months(period) values(current_period) on conflict do nothing;
  select * into strict month from app.ai_budget_months where period = current_period for update;
  overhead := greatest(overhead,month.overhead_nanoeur);
  if month.spent_nanoeur + month.reserved_nanoeur + overhead + cost > 5000000000 then
    return jsonb_build_object('operationId',operation,'sendAllowed',false,'state','exhausted');
  end if;
  update app.ai_budget_months set reserved_nanoeur = reserved_nanoeur + cost::bigint,
    overhead_nanoeur = overhead where period = current_period;
  insert into app.ai_budget_reservations(operation_id,authority_id,policy_id,environment,auth_user_id,profile_id,run_id,
    period,input_limit,output_limit,reserved_nanoeur)
    values(operation,control.authority_id,requested_policy,requested_environment,current_setting('app.current_auth_user_id')::uuid,
      current_setting('app.current_profile_id')::uuid,current_setting('app.current_run_id')::uuid,current_period,input_token_limit,output_token_limit,cost::bigint);
  return jsonb_build_object('operationId',operation,'sendAllowed',true,'state','reserved','reservedNanoeur',cost::text);
end $$;

create function app.settle_ai_budget(operation uuid, requested_authority uuid, final_usage jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare control app.ai_budget_control; selected app.ai_budget_reservations; receipt app.ai_budget_settlements;
  policy jsonb; reason text; input_tokens bigint; output_tokens bigint; cost bigint;
begin
  select * into strict control from app.ai_budget_control where singleton for update;
  if requested_authority is null or requested_authority <> control.authority_id then
    raise exception 'AI budget authority unavailable' using errcode = '42501';
  end if;
  select * into selected from app.ai_budget_reservations where operation_id = operation;
  if not found then raise exception 'AI budget reservation unavailable' using errcode = '22023'; end if;
  select * into receipt from app.ai_budget_settlements where operation_id = operation;
  if found then
    if receipt.usage is distinct from final_usage then
      raise exception 'AI budget settlement changed' using errcode = '40001';
    end if;
    return jsonb_build_object('operationId',operation,'state','settled','chargedNanoeur',receipt.charged_nanoeur::text);
  end if;
  select config into strict policy from app.ai_budget_policies where operation_id = selected.policy_id;
  reason := 'usage-unverified';
  if final_usage is null or jsonb_typeof(final_usage) <> 'object' or octet_length(final_usage::text) > 1024 then
    insert into app.ai_budget_unknowns(operation_id,reason) values(operation,reason) on conflict do nothing;
    return jsonb_build_object('operationId',operation,'state','unknown','reason',reason);
  end if;
  -- Only the normalized final text-token contract can release a reservation.
  if final_usage is not null and jsonb_typeof(final_usage) = 'object' and octet_length(final_usage::text) <= 1024
    and final_usage - array['final','provider','model','tier','currency','requestId','inputTokens','outputTokens'] = '{}'::jsonb
    and (select count(*) from jsonb_object_keys(final_usage)) = 8
    and final_usage->'final' = 'true'::jsonb
    and final_usage->>'provider' = policy->>'provider' and final_usage->>'model' = policy->>'model'
    and final_usage->>'tier' = policy->>'tier' and final_usage->>'currency' = policy->>'currency'
    and jsonb_typeof(final_usage->'requestId') = 'string' and (final_usage->>'requestId') ~ '^[A-Za-z0-9._:-]{1,120}$'
    and jsonb_typeof(final_usage->'inputTokens') = 'number' and jsonb_typeof(final_usage->'outputTokens') = 'number' then
    if (final_usage->>'inputTokens')::numeric >= 0 and (final_usage->>'outputTokens')::numeric >= 0
      and (final_usage->>'inputTokens')::numeric = trunc((final_usage->>'inputTokens')::numeric)
      and (final_usage->>'outputTokens')::numeric = trunc((final_usage->>'outputTokens')::numeric) then
      if (final_usage->>'inputTokens')::numeric > selected.input_limit
        or (final_usage->>'outputTokens')::numeric > selected.output_limit then
        reason := 'usage-exceeds-reservation';
        update app.ai_budget_control set suspended = true where singleton;
      elsif exists(select 1 from app.ai_budget_settlements where provider = policy->>'provider' and request_id = final_usage->>'requestId') then
        reason := 'usage-reused';
      else
        input_tokens := (final_usage->>'inputTokens')::bigint;
        output_tokens := (final_usage->>'outputTokens')::bigint;
        cost := app.ai_budget_cost(policy,input_tokens,output_tokens)::bigint;
        perform 1 from app.ai_budget_months where period = selected.period for update;
        update app.ai_budget_months set reserved_nanoeur = reserved_nanoeur - selected.reserved_nanoeur,
          spent_nanoeur = spent_nanoeur + cost where period = selected.period;
        insert into app.ai_budget_settlements(operation_id,provider,request_id,usage,charged_nanoeur)
          values(operation,policy->>'provider',final_usage->>'requestId',final_usage,cost);
        return jsonb_build_object('operationId',operation,'state','settled','chargedNanoeur',cost::text);
      end if;
    end if;
  end if;
  insert into app.ai_budget_unknowns(operation_id,reason) values(operation,reason) on conflict do nothing;
  return jsonb_build_object('operationId',operation,'state','unknown','reason',reason);
end $$;

create function app.current_ai_budget_status() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare control app.ai_budget_control; policy jsonb; month app.ai_budget_months; current_period date; state text;
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'AI budget actor unavailable' using errcode = '42501';
  end if;
  if not (app.current_premium_ai_access()->>'premium')::boolean then
    return jsonb_build_object('state','premium-required');
  end if;
  select * into strict control from app.ai_budget_control where singleton;
  select config into policy from app.ai_budget_policies where operation_id = control.policy_id;
  current_period := app.ai_budget_period(clock_timestamp());
  state := 'unavailable';
  if not control.suspended and policy->>'enabled' = 'true' and (policy->>'validUntil')::timestamptz > clock_timestamp() then
    select * into month from app.ai_budget_months m where m.period = current_period;
    state := case when coalesce(month.spent_nanoeur,0) + coalesce(month.reserved_nanoeur,0)
      + greatest(coalesce(month.overhead_nanoeur,0),(policy->>'monthlyOverheadNanoeur')::bigint) >= 5000000000 then 'exhausted' else 'ready' end;
  end if;
  return jsonb_build_object('state',state,'resetsAt',(current_period + interval '1 month')::timestamp at time zone 'Europe/Berlin');
end $$;

-- No default PUBLIC/browser/ordinary worker execution or private helper access.
do $$ declare signature text; begin
  foreach signature in array array['reject_ai_budget_history_change()','ai_budget_period(timestamptz)',
    'validate_ai_budget_policy(jsonb)','ai_budget_cost(jsonb,bigint,bigint)',
    'set_ai_budget_policy(uuid,integer,jsonb)','reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint)',
    'settle_ai_budget(uuid,uuid,jsonb)','current_ai_budget_status()'] loop
    execute 'alter function app.' || signature || ' owner to app_owner';
    execute 'revoke all on function app.' || signature || ' from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker';
  end loop;
end $$;
grant execute on function app.reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint), app.settle_ai_budget(uuid,uuid,jsonb) to app_ai_budget_worker;
grant execute on function app.current_ai_budget_status() to app_runtime;
