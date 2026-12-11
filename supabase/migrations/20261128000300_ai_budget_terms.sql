-- MOV-319: immutable active cost terms for server adapters, never browser pricing control.
create function app.ai_budget_policy_terms(requested_authority uuid, requested_policy uuid, requested_environment text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare control app.ai_budget_control; policy jsonb;
begin
  select * into strict control from app.ai_budget_control where singleton;
  if requested_authority is null or requested_authority <> control.authority_id then
    raise exception 'AI budget authority unavailable' using errcode = '42501';
  end if;
  if control.suspended or requested_policy is distinct from control.policy_id then return null; end if;
  select config into policy from app.ai_budget_policies where operation_id = control.policy_id;
  if policy is null or policy->>'enabled' <> 'true' or requested_environment is null
    or requested_environment <> policy->>'environment' or (policy->>'validUntil')::timestamptz <= clock_timestamp() then
    return null;
  end if;
  return jsonb_build_object('provider',policy->>'provider','model',policy->>'model','tier',policy->>'tier',
    'currency',policy->>'currency','features',policy->>'features',
    'inputPerMillion',policy->>'inputPerMillion','outputPerMillion',policy->>'outputPerMillion',
    'eurPerCurrencyUnit',policy->>'eurPerCurrencyUnit','extrasMultiplierPpm',policy->>'extrasMultiplierPpm',
    'fixedNanoeur',policy->>'fixedNanoeur','validUntil',policy->>'validUntil');
end $$;
alter function app.ai_budget_policy_terms(uuid,uuid,text) owner to app_owner;
revoke all on function app.ai_budget_policy_terms(uuid,uuid,text)
  from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker,app_calendar_worker;
grant execute on function app.ai_budget_policy_terms(uuid,uuid,text) to app_ai_budget_worker;
