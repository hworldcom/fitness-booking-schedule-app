-- Existing issuer/actor approvals still work. A separate owner grant may
-- recognize the verified application actors of one exact external run.
create table app.ai_budget_issuer_runs (
  login_role text not null references app.ai_budget_issuers(login_role),
  run_id uuid not null,
  enabled boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  valid_until timestamptz not null,
  primary key (login_role, run_id),
  check (valid_until > created_at and valid_until <= created_at + interval '30 days')
);
alter table app.ai_budget_issuer_runs owner to app_owner;
alter table app.ai_budget_issuer_runs enable row level security;
alter table app.ai_budget_issuer_runs force row level security;
revoke all on app.ai_budget_issuer_runs from public, anon, authenticated,
  service_role, app_runtime, app_notification_worker, app_media_worker,
  app_calendar_worker, app_ai_budget_worker;
create policy internal on app.ai_budget_issuer_runs to app_owner
  using (true) with check (true);

create or replace function app.ai_budget_financial_actor_valid() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  actor_id uuid := nullif(current_setting('app.current_auth_user_id', true), '')::uuid;
  profile uuid := nullif(current_setting('app.current_profile_id', true), '')::uuid;
  dataset uuid := nullif(current_setting('app.current_run_id', true), '')::uuid;
  role_name text := current_setting('app.current_run_role', true);
begin
  if exists (select 1 from app.ai_budget_issuers where login_role = session_user) then
    return exists (
      select 1 from app.ai_budget_issuer_actors a
      where a.login_role = session_user and a.enabled and a.valid_until > clock_timestamp()
        and a.auth_user_id = actor_id and a.profile_id = profile
        and a.run_id = dataset and a.run_role = role_name
    ) or exists (
      select 1 from app.ai_budget_issuer_runs r
      where r.login_role = session_user and r.enabled and r.valid_until > clock_timestamp()
        and r.run_id = dataset and actor_id is not null and profile is not null
        and role_name in ('member', 'operator')
    );
  end if;
  return app.authorized_actor_context_valid(null, null, null);
end $$;

-- Replace only the named gates. Existing reserve/settle, month, replay, owner,
-- journal, approval and grant logic remains in the original functions.
do $$
declare
  signature text;
  original text;
  definition text;
  body text;
  old_gate text;
begin
  foreach signature in array array[
    'reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint)',
    'reserve_ai_audio_budget(uuid,uuid,uuid,text,text,integer)',
    'reserve_ai_speech_budget(uuid,uuid,uuid,text,text)',
    'current_ai_budget_status()',
    'assistant_coach_command(text,uuid,text,jsonb)'
  ] loop
    select p.prosrc, pg_get_functiondef(p.oid) into strict original, definition
      from pg_proc p where p.oid = ('app.' || signature)::regprocedure;
    if signature = 'assistant_coach_command(text,uuid,text,jsonb)' then
      old_gate := $gate$if (app.current_premium_ai_access()->>'premium')::boolean is distinct from true then
    raise exception 'assistant access unavailable' using errcode='42501';end if;$gate$;
      body := replace(original, old_gate, '');
      body := replace(body, 'checks current capability and premium.', 'checks current coach capability.');
    elsif signature = 'current_ai_budget_status()' then
      old_gate := $gate$if not app.ai_budget_financial_premium() then
    return jsonb_build_object('state','premium-required');
  end if;$gate$;
      body := replace(original, old_gate, '');
    else
      old_gate := 'if not app.ai_budget_financial_premium() then';
      body := replace(original, old_gate, 'if not app.ai_budget_financial_actor_valid() then');
      body := replace(body, 'premium AI access unavailable', 'AI budget actor unavailable');
    end if;
    if position(old_gate in original) = 0 then
      raise exception 'Unexpected Assistant eligibility gate: %', signature;
    end if;
    execute replace(definition, original, body);
  end loop;
end $$;
