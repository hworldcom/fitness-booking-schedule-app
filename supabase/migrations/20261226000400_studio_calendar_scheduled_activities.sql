-- Keep ordinary availability out of the owner calendar before paging and daily counts.
-- Exact dated offers may still appear as their materialized slot after a request.
do $migration$
declare
  definition text := pg_catalog.pg_get_functiondef('app.owned_coach_calendar(jsonb)'::regprocedure);
  before_clause text := $body$      (with_history and s.status='withdrawn') or (
        s.status='open' and can_schedule and app.private_booking_slot_in_horizon(s,checked_at)$body$;
  after_clause text := $body$      (
        s.status='open' and can_schedule
        and (s.private_session_settings_snapshot->>'startsAt')::timestamptz=s.starts_at
        and app.private_booking_slot_in_horizon(s,checked_at)$body$;
begin
  if (length(definition) - length(replace(definition, before_clause, ''))) <> length(before_clause) then
    raise exception 'Unexpected owner calendar function definition';
  end if;
  execute replace(definition, before_clause, after_clause);
end;
$migration$;
