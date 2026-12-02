-- MOV-330: owner-reviewed policies may remain valid for at most 30 days.
-- Monetary bounds, expiry checks, immutable receipts and function authority stay intact.
do $$
declare definition text;
begin
  select pg_get_functiondef('app.validate_ai_budget_policy(jsonb)'::regprocedure)
    into strict definition;
  if position('clock_timestamp() + interval ''24 hours''' in definition) = 0
    or position('clock_timestamp() + interval ''30 days''' in definition) <> 0 then
    raise exception 'unexpected AI budget validity definition';
  end if;
  execute replace(definition,
    'clock_timestamp() + interval ''24 hours''',
    'clock_timestamp() + interval ''30 days''');
end $$;
