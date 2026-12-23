-- MOV-376: opt-in USD5 API-usage admission; immutable EUR evidence is retained.
-- No activation, price approval, account grant or provider call on installation.
create table app.ai_budget_currency_control (
  singleton boolean primary key default true check(singleton),
  currency text not null default 'EUR' check(currency in ('EUR','USD')),
  operation_id uuid unique,
  check((currency='EUR' and operation_id is null) or (currency='USD' and operation_id is not null))
);
insert into app.ai_budget_currency_control(singleton) values(true);
create table app.ai_budget_usd_carryover (
  period date primary key check(extract(day from period)=1),
  operation_id uuid not null unique,
  source_policy_id uuid not null references app.ai_budget_policies(operation_id),
  source_nanoeur bigint not null check(source_nanoeur>=0),
  amount_nanousd bigint not null check(amount_nanousd between 0 and 5000000000),
  created_at timestamptz not null default clock_timestamp()
);
create table app.ai_budget_token_details (
  operation_id uuid primary key references app.ai_budget_settlements(operation_id),
  cached_tokens bigint not null check(cached_tokens between 0 and 1000000),
  cache_write_tokens bigint not null check(cache_write_tokens between 0 and 1000000),
  created_at timestamptz not null default clock_timestamp()
);
do $$ declare relation text; begin
  foreach relation in array array['ai_budget_currency_control','ai_budget_usd_carryover','ai_budget_token_details'] loop
    execute format('alter table app.%I owner to app_owner',relation);
    execute format('alter table app.%I enable row level security',relation);
    execute format('alter table app.%I force row level security',relation);
    execute format('revoke all on app.%I from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker',relation);
    execute format('create policy internal on app.%I to app_owner using(true) with check(true)',relation);
    if relation<>'ai_budget_currency_control' then
      execute format('create trigger immutable_history before update or delete on app.%I for each row execute function app.reject_ai_budget_history_change()',relation);
      execute format('create trigger immutable_truncate before truncate on app.%I for each statement execute function app.reject_ai_budget_history_change()',relation);
    end if;
  end loop;
end $$;

create function app.ai_budget_uses_usd() returns boolean
language plpgsql stable security definer set search_path='' as $$
declare result boolean; begin
  select currency='USD' into strict result from app.ai_budget_currency_control where singleton;
  return result;
end;
$$;

-- Dollar prices are pinned by the original immutable admission policy. No FX,
-- tax or payment multiplier belongs in this calculation. Cache categories are
-- disjoint input subsets; reasoning is already included in output tokens.
create function app.ai_budget_usd_cost(kind text,policy jsonb,input_tokens numeric,
  output_tokens numeric,audio_tokens numeric,seconds numeric,cached numeric default 0,
  written numeric default 0,maximum boolean default false) returns numeric
language plpgsql immutable strict set search_path='' as $$
declare cost numeric; input_rate numeric; output_rate numeric; long_context boolean;
begin
  if policy->>'currency'<>'USD' or (policy->>'fixedNanoeur')::numeric<>0
    or least(input_tokens,output_tokens,audio_tokens,seconds,cached,written)<0
    or cached+written>input_tokens then
    raise exception 'unsupported USD cost basis' using errcode='22023';
  end if;
  if kind='text' then
    input_rate:=(policy->>'inputPerMillion')::numeric;
    output_rate:=(policy->>'outputPerMillion')::numeric;
    -- These cache/context rules are model-specific. Other providers retain
    -- their reviewed ordinary prices without invented cache discounts.
    if policy->>'provider'='openai' and policy->>'model'='gpt-6-luna' then
      long_context:=input_tokens>272000;
      input_rate:=input_rate*case when long_context then 2 else 1 end;
      output_rate:=output_rate*case when long_context then 1.5 else 1 end;
      cost:=case when maximum then input_tokens*input_rate*1.25
        else (input_tokens-cached-written)*input_rate+cached*input_rate*0.1+written*input_rate*1.25 end;
    else
      cost:=input_tokens*input_rate;
    end if;
    cost:=(cost+output_tokens*output_rate)/1000000;
  elsif kind='audio' then
    cost:=seconds/60*(policy->>'pricePerMinute')::numeric;
  elsif kind='speech' then
    cost:=(input_tokens*(policy->>'inputPerMillion')::numeric
      +output_tokens*(policy->>'textOutputPerMillion')::numeric
      +audio_tokens*(policy->>'audioOutputPerMillion')::numeric)/1000000;
  else raise exception 'unsupported USD channel' using errcode='22023'; end if;
  if cost is null or cost<0 then raise exception 'invalid USD cost' using errcode='22023'; end if;
  return ceil(cost*1000000000);
end $$;

-- A small monthly pool is projected from the immutable attempts, rather than
-- maintaining a second mutable spending counter. Admissions and settlements
-- already serialize on the original global control lock.
create function app.ai_budget_usd_totals(requested_period date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare spent numeric; held numeric; carried numeric; unknown_count bigint;
begin
  with attempts as (
    select s.operation_id settled,
      app.ai_budget_usd_cost('text',p.config,
        case when s.operation_id is null then r.input_limit else (s.usage->>'inputTokens')::numeric end,
        case when s.operation_id is null then r.output_limit else (s.usage->>'outputTokens')::numeric end,
        0,0,coalesce(d.cached_tokens,0),coalesce(d.cache_write_tokens,0),s.operation_id is null or d.operation_id is null) amount
      from app.ai_budget_reservations r join app.ai_budget_policies p on p.operation_id=r.policy_id
      left join app.ai_budget_settlements s on s.operation_id=r.operation_id
      left join app.ai_budget_token_details d on d.operation_id=r.operation_id
      where r.period=requested_period
    union all
    select s.operation_id,app.ai_budget_usd_cost('audio',p.config,0,0,0,
      case when s.operation_id is null then r.duration_limit_seconds else (s.usage->>'seconds')::numeric end)
      from app.ai_audio_reservations r join app.ai_audio_policies p on p.operation_id=r.policy_id
      left join app.ai_audio_settlements s on s.operation_id=r.operation_id where r.period=requested_period
    union all
    select s.operation_id,app.ai_budget_usd_cost('speech',p.config,
      case when s.operation_id is null then r.input_limit else (s.usage->>'inputTokens')::numeric end,
      case when s.operation_id is null then 0 else (s.usage->>'textTokens')::numeric end,
      case when s.operation_id is null then r.output_limit else (s.usage->>'audioTokens')::numeric end,0)
      from app.ai_speech_reservations r join app.ai_speech_policies p on p.operation_id=r.policy_id
      left join app.ai_speech_settlements s on s.operation_id=r.operation_id where r.period=requested_period
  ) select coalesce(sum(amount) filter(where settled is not null),0),
      coalesce(sum(amount) filter(where settled is null),0),count(*) filter(where settled is null)
    into spent,held,unknown_count from attempts;
  select coalesce(sum(amount_nanousd),0) into carried from app.ai_budget_usd_carryover where period=requested_period;
  return jsonb_build_object('currency','USD','limitNanoUsd','5000000000',
    'spentNanoUsd',spent::text,'reservedNanoUsd',held::text,'carryoverNanoUsd',carried::text,
    'remainingNanoUsd',greatest(0,5000000000-spent-held-carried)::text,
    'unsettledAttempts',unknown_count);
end $$;
create function app.ai_budget_usd_committed(requested_period date) returns numeric
language sql security definer set search_path='' as $$
  select (v->>'spentNanoUsd')::numeric+(v->>'reservedNanoUsd')::numeric+(v->>'carryoverNanoUsd')::numeric
    from (select app.ai_budget_usd_totals(requested_period) v) s;
$$;

create function app.enable_ai_budget_usd(operation uuid,requested_authority uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare control app.ai_budget_control; currency_control app.ai_budget_currency_control;
  policy jsonb; current_period date; overhead bigint; converted numeric;
begin
  if operation is null then raise exception 'invalid USD activation' using errcode='22023'; end if;
  select * into strict control from app.ai_budget_control where singleton for update;
  if requested_authority is distinct from control.authority_id then
    raise exception 'AI budget authority unavailable' using errcode='42501'; end if;
  select * into strict currency_control from app.ai_budget_currency_control where singleton for update;
  if currency_control.currency='USD' then
    if currency_control.operation_id<>operation then raise exception 'USD already activated' using errcode='40001'; end if;
    return jsonb_build_object('currency','USD','operationId',operation);
  end if;
  current_period:=app.ai_budget_period(clock_timestamp());
  select config into strict policy from app.ai_budget_policies where operation_id=control.policy_id;
  if policy->>'currency'<>'USD' or (policy->>'fixedNanoeur')::numeric<>0 then
    raise exception 'unsupported USD activation basis' using errcode='22023'; end if;
  select coalesce(max(overhead_nanoeur),0) into overhead from app.ai_budget_months where period=current_period;
  converted:=ceil(overhead/((policy->>'eurPerCurrencyUnit')::numeric*(policy->>'extrasMultiplierPpm')::numeric/1000000));
  insert into app.ai_budget_usd_carryover(period,operation_id,source_policy_id,source_nanoeur,amount_nanousd)
    values(current_period,operation,control.policy_id,overhead,converted::bigint);
  if app.ai_budget_usd_committed(current_period)>5000000000 then
    raise exception 'historical usage exceeds USD allowance' using errcode='22023'; end if;
  update app.ai_budget_currency_control set currency='USD',operation_id=operation where singleton;
  return jsonb_build_object('currency','USD','operationId',operation);
end $$;

-- The original EUR fields continue to record the original policy's modeled
-- costs. They are NOT USD counters. Their old amount ceilings must not impose
-- a second EUR5 limit after activation. Original nonnegative checks remain.
do $$ declare relation text; constraint_name text; found_count integer:=0; begin
  foreach relation in array array['ai_budget_months','ai_budget_reservations','ai_budget_settlements',
    'ai_audio_reservations','ai_audio_settlements','ai_speech_reservations','ai_speech_settlements'] loop
    for constraint_name in select c.conname from pg_constraint c
      where c.conrelid=('app.'||relation)::regclass and c.contype='c'
      and position('5000000000' in pg_get_constraintdef(c.oid))>0 loop
      execute format('alter table app.%I drop constraint %I',relation,constraint_name);
      found_count:=found_count+1;
    end loop;
    if relation like '%reservations' then
      execute format('alter table app.%I add constraint positive_legacy_reservation check(reserved_nanoeur>=1)',relation);
    elsif relation like '%settlements' then
      execute format('alter table app.%I add constraint nonnegative_legacy_charge check(charged_nanoeur>=0)',relation);
    end if;
  end loop;
  if found_count<>7 then raise exception 'Unexpected legacy financial constraints'; end if;
end $$;

-- Narrow guarded rewrites retain the existing signatures, actor/issuer gates,
-- global locks, policies, idempotency, receipts, and original-period recovery.
do $$ declare signature text; definition text; original text; body text;
  old_gate text; new_gate text; candidate text; begin
  foreach signature in array array['reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint)',
    'reserve_ai_audio_budget(uuid,uuid,uuid,text,text,integer)',
    'reserve_ai_speech_budget(uuid,uuid,uuid,text,text)'] loop
    select p.prosrc,pg_get_functiondef(p.oid) into strict original,definition
      from pg_proc p where p.oid=('app.'||signature)::regprocedure;
    if signature like 'reserve_ai_audio%' then
      old_gate:='month.spent_nanoeur+month.reserved_nanoeur+greatest(month.overhead_nanoeur,(parent->>''monthlyOverheadNanoeur'')::bigint)+cost>5000000000';
      candidate:='app.ai_budget_usd_cost(''audio'',policy,0,0,0,60)';
      body:=replace(original,'cost+(parent->>''monthlyOverheadNanoeur'')::bigint>5000000000',
        'not app.ai_budget_uses_usd() and cost+(parent->>''monthlyOverheadNanoeur'')::bigint>5000000000');
    elsif signature like 'reserve_ai_speech%' then
      old_gate:='month.spent_nanoeur+month.reserved_nanoeur+greatest(month.overhead_nanoeur,(parent->>''monthlyOverheadNanoeur'')::bigint)+cost>5000000000';
      candidate:='app.ai_budget_usd_cost(''speech'',policy,8192,0,2048,0)';
      body:=replace(original,'cost+(parent->>''monthlyOverheadNanoeur'')::bigint>5000000000',
        'not app.ai_budget_uses_usd() and cost+(parent->>''monthlyOverheadNanoeur'')::bigint>5000000000');
    else
      old_gate:='month.spent_nanoeur + month.reserved_nanoeur + overhead + cost > 5000000000';
      candidate:='app.ai_budget_usd_cost(''text'',policy,input_token_limit,output_token_limit,0,0,0,0,true)';
      body:=replace(original,'cost > 5000000000 or cost + overhead > 5000000000',
        'not app.ai_budget_uses_usd() and (cost > 5000000000 or cost + overhead > 5000000000)');
    end if;
    new_gate:='(case when app.ai_budget_uses_usd() then app.ai_budget_usd_committed(current_period)+'||candidate||'>5000000000 else '||old_gate||' end)';
    if position(old_gate in original)=0 or body=original then raise exception 'Unexpected admission body: %',signature; end if;
    body:=replace(body,old_gate,new_gate);
    execute replace(definition,original,body);
  end loop;
  signature:='current_ai_budget_status()';
  select p.prosrc,pg_get_functiondef(p.oid) into strict original,definition
    from pg_proc p where p.oid=('app.'||signature)::regprocedure;
  old_gate:='coalesce(month.spent_nanoeur,0) + coalesce(month.reserved_nanoeur,0)
      + greatest(coalesce(month.overhead_nanoeur,0),(policy->>''monthlyOverheadNanoeur'')::bigint) >= 5000000000';
  if position(old_gate in original)=0 then raise exception 'Unexpected status body'; end if;
  body:=replace(original,old_gate,'(case when app.ai_budget_uses_usd() then app.ai_budget_usd_committed(current_period)>=5000000000 else '||old_gate||' end)');
  execute replace(definition,original,body);
  signature:='set_ai_budget_policy(uuid,integer,jsonb)';
  select p.prosrc,pg_get_functiondef(p.oid) into strict original,definition
    from pg_proc p where p.oid=('app.'||signature)::regprocedure;
  old_gate:='month.spent_nanoeur + month.reserved_nanoeur + overhead > 5000000000';
  if position(old_gate in original)=0 then raise exception 'Unexpected policy body'; end if;
  body:=replace(original,old_gate,'not app.ai_budget_uses_usd() and '||old_gate);
  body:=replace(body,'perform app.validate_ai_budget_policy(requested_config);',
    'perform app.validate_ai_budget_policy(requested_config);
    if app.ai_budget_uses_usd() and requested_config->>''enabled''=''true''
      and (requested_config->>''currency''<>''USD'' or (requested_config->>''fixedNanoeur'')::numeric<>0
        or (requested_config->>''monthlyOverheadNanoeur'')::numeric<>0) then
      raise exception ''USD policies exclude FX, fees and new overhead'' using errcode=''22023''; end if;');
  execute replace(definition,original,body);
end $$;

-- Preserve the exact old normalized receipt; supplementary cache counts have
-- their own immutable metadata. No runtime/browser gets helper/table access.
create function app.settle_ai_budget_with_cache(operation uuid,requested_authority uuid,final_usage jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; cached numeric; written numeric; prior app.ai_budget_token_details;
begin
  perform 1 from app.ai_budget_control where singleton for update;
  if (final_usage ? 'cachedInputTokens' and jsonb_typeof(final_usage->'cachedInputTokens')<>'number')
    or (final_usage ? 'cacheWriteInputTokens' and jsonb_typeof(final_usage->'cacheWriteInputTokens')<>'number') then
    return app.settle_ai_budget(operation,requested_authority,null);
  end if;
  cached:=coalesce((final_usage->>'cachedInputTokens')::numeric,0);
  written:=coalesce((final_usage->>'cacheWriteInputTokens')::numeric,0);
  if cached<0 or written<0 or cached<>trunc(cached) or written<>trunc(written)
    or cached+written>coalesce((final_usage->>'inputTokens')::numeric,-1) then
    return app.settle_ai_budget(operation,requested_authority,null);
  end if;
  result:=app.settle_ai_budget(operation,requested_authority,
    final_usage-array['cachedInputTokens','cacheWriteInputTokens']);
  if result->>'state'='settled' then
    -- Original authority/issuer and exact-receipt checks precede any lookup
    -- that could reveal another issuer's supplementary billing metadata.
    select * into prior from app.ai_budget_token_details where operation_id=operation;
    if found and (prior.cached_tokens<>cached or prior.cache_write_tokens<>written) then
      raise exception 'AI budget cache evidence changed' using errcode='40001'; end if;
    insert into app.ai_budget_token_details(operation_id,cached_tokens,cache_write_tokens)
      values(operation,cached::bigint,written::bigint) on conflict do nothing;
  end if;
  return result;
exception when invalid_text_representation or numeric_value_out_of_range then
  return app.settle_ai_budget(operation,requested_authority,null);
end $$;

do $$ declare signature text; begin
  foreach signature in array array['ai_budget_uses_usd()',
    'ai_budget_usd_cost(text,jsonb,numeric,numeric,numeric,numeric,numeric,numeric,boolean)',
    'ai_budget_usd_totals(date)','ai_budget_usd_committed(date)',
    'enable_ai_budget_usd(uuid,uuid)','settle_ai_budget_with_cache(uuid,uuid,jsonb)'] loop
    execute 'alter function app.'||signature||' owner to app_owner';
    execute 'revoke all on function app.'||signature||' from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker';
  end loop;
end $$;
grant execute on function app.settle_ai_budget_with_cache(uuid,uuid,jsonb) to app_ai_budget_worker;
