-- MOV-371: external callers use the existing financial pool, never domain authority.
-- Installation registers no issuer/actor and changes no policy, balance or price.
create table app.ai_budget_issuers (
  login_role text primary key check (login_role ~ '^[a-z][a-z0-9_]{2,62}$'),
  created_at timestamptz not null default clock_timestamp()
);
create table app.ai_budget_issuer_actors (
  login_role text not null references app.ai_budget_issuers(login_role),
  auth_user_id uuid not null,
  profile_id uuid not null,
  run_id uuid not null,
  run_role text not null check (run_role in ('member','operator')),
  enabled boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  valid_until timestamptz not null,
  primary key(login_role,auth_user_id,profile_id,run_id,run_role),
  check (valid_until > created_at and valid_until <= created_at + interval '30 days')
);
-- The permanent issuer/channel/actor binding survives admission revocation.
create table app.ai_budget_issuer_operations (
  operation_id uuid primary key,
  channel text not null check (channel in ('text','audio','speech')),
  login_role text not null references app.ai_budget_issuers(login_role),
  auth_user_id uuid not null,
  profile_id uuid not null,
  run_id uuid not null,
  run_role text not null,
  created_at timestamptz not null default clock_timestamp()
);
do $$ declare relation text; begin
  foreach relation in array array['ai_budget_issuers','ai_budget_issuer_actors','ai_budget_issuer_operations'] loop
    execute format('alter table app.%I owner to app_owner',relation);
    execute format('alter table app.%I enable row level security',relation);
    execute format('alter table app.%I force row level security',relation);
    execute format('revoke all on app.%I from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker',relation);
    execute format('create policy internal on app.%I to app_owner using (true) with check (true)',relation);
    if relation <> 'ai_budget_issuer_actors' then
      execute format('create trigger immutable_history before update or delete on app.%I for each row execute function app.reject_ai_budget_history_change()',relation);
      execute format('create trigger immutable_truncate before truncate on app.%I for each statement execute function app.reject_ai_budget_history_change()',relation);
    end if;
  end loop;
end $$;

create function app.ai_budget_financial_actor_valid() returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if exists(select 1 from app.ai_budget_issuers where login_role=session_user) then
    return exists(select 1 from app.ai_budget_issuer_actors a
      where a.login_role=session_user and a.enabled and a.valid_until>clock_timestamp()
      and a.auth_user_id=nullif(current_setting('app.current_auth_user_id',true),'')::uuid
      and a.profile_id=nullif(current_setting('app.current_profile_id',true),'')::uuid
      and a.run_id=nullif(current_setting('app.current_run_id',true),'')::uuid
      and a.run_role=current_setting('app.current_run_role',true));
  end if;
  return app.authorized_actor_context_valid(null,null,null);
end $$;
create function app.ai_budget_financial_premium() returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if exists(select 1 from app.ai_budget_issuers where login_role=session_user) then
    return app.ai_budget_financial_actor_valid();
  end if;
  return (app.current_premium_ai_access()->>'premium')::boolean;
end $$;
create function app.ai_budget_bind_issuer(operation uuid,kind text) returns boolean
language plpgsql security definer set search_path='' as $$
declare binding app.ai_budget_issuer_operations;
begin
  if not exists(select 1 from app.ai_budget_issuers where login_role=session_user) then
    return app.ai_budget_financial_actor_valid() and (operation is null or not exists(select 1 from app.ai_budget_issuer_operations where operation_id=operation));
  end if;
  select * into binding from app.ai_budget_issuer_operations where operation_id=operation;
  if found then
    return coalesce(binding.login_role=session_user and binding.channel=kind
      and binding.auth_user_id=nullif(current_setting('app.current_auth_user_id',true),'')::uuid
      and binding.profile_id=nullif(current_setting('app.current_profile_id',true),'')::uuid
      and binding.run_id=nullif(current_setting('app.current_run_id',true),'')::uuid
      and binding.run_role=current_setting('app.current_run_role',true),false);
  end if;
  if not app.ai_budget_financial_actor_valid() then return false; end if;
  if operation is null then return true; end if; -- original argument validation remains authoritative
  insert into app.ai_budget_issuer_operations(operation_id,channel,login_role,auth_user_id,profile_id,run_id,run_role)
    values(operation,kind,session_user,current_setting('app.current_auth_user_id')::uuid,
      current_setting('app.current_profile_id')::uuid,current_setting('app.current_run_id')::uuid,
      current_setting('app.current_run_role')) on conflict do nothing;
  select * into strict binding from app.ai_budget_issuer_operations where operation_id=operation for update;
  return binding.login_role=session_user and binding.channel=kind
    and binding.auth_user_id=current_setting('app.current_auth_user_id')::uuid
    and binding.profile_id=current_setting('app.current_profile_id')::uuid
    and binding.run_id=current_setting('app.current_run_id')::uuid
    and binding.run_role=current_setting('app.current_run_role');
end $$;
create function app.ai_budget_issuer_settlement_allowed(operation uuid,kind text) returns boolean
language sql stable security definer set search_path='' as $$
  select not exists(select 1 from app.ai_budget_issuers where login_role=session_user)
    or exists(select 1 from app.ai_budget_issuer_operations
      where operation_id=operation and channel=kind and login_role=session_user);
$$;

-- Keep the exact existing accounting bodies, locks, rates, owners and ACLs.
-- Only narrowly identified admission/settlement predicates may change.
do $$ declare signature text; kind text; body text; original text; definition text; begin
  foreach signature in array array[
    'reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint)',
    'reserve_ai_audio_budget(uuid,uuid,uuid,text,text,integer)',
    'reserve_ai_speech_budget(uuid,uuid,uuid,text,text)',
    'current_ai_budget_status()'] loop
    select p.prosrc,pg_get_functiondef(p.oid) into strict original,definition
      from pg_proc p where p.oid=('app.'||signature)::regprocedure;
    if position('app.authorized_actor_context_valid(null,null,null)' in original)=0
      or position('(app.current_premium_ai_access()->>''premium'')::boolean' in original)=0 then
      raise exception 'Unexpected budget admission source: %',signature;
    end if;
    kind:=case when signature like 'reserve_ai_audio%' then 'audio'
      when signature like 'reserve_ai_speech%' then 'speech' else 'text' end;
    body:=replace(original,'app.authorized_actor_context_valid(null,null,null)',
      case when signature='current_ai_budget_status()' then 'app.ai_budget_financial_actor_valid()'
        else format('app.ai_budget_bind_issuer(operation,%L)',kind) end);
    body:=replace(body,'(app.current_premium_ai_access()->>''premium'')::boolean','app.ai_budget_financial_premium()');
    execute replace(definition,original,body);
  end loop;
  foreach signature in array array['settle_ai_budget(uuid,uuid,jsonb)',
    'settle_ai_audio_budget(uuid,uuid,jsonb)','settle_ai_speech_budget(uuid,uuid,jsonb)'] loop
    select p.prosrc,pg_get_functiondef(p.oid) into strict original,definition
      from pg_proc p where p.oid=('app.'||signature)::regprocedure;
    kind:=case when signature like 'settle_ai_audio%' then 'audio'
      when signature like 'settle_ai_speech%' then 'speech' else 'text' end;
    body:=regexp_replace(original,'\mbegin\M',format(E'begin\n  if not app.ai_budget_issuer_settlement_allowed(operation,%L) then raise exception ''AI budget issuer unavailable'' using errcode=''42501''; end if;',kind),'i');
    if body=original then raise exception 'Unexpected budget settlement source: %',signature; end if;
    execute replace(definition,original,body);
  end loop;
end $$;
do $$ declare signature text; begin
  foreach signature in array array['ai_budget_financial_actor_valid()','ai_budget_financial_premium()',
    'ai_budget_bind_issuer(uuid,text)','ai_budget_issuer_settlement_allowed(uuid,text)'] loop
    execute 'alter function app.'||signature||' owner to app_owner';
    execute 'revoke all on function app.'||signature||' from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker,app_ai_budget_worker';
  end loop;
end $$;
-- Status remains actor-bound and reveals no raw ledger or issuer information.
grant execute on function app.current_ai_budget_status() to app_ai_budget_worker;
