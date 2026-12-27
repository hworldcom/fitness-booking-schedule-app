-- MOV-499: scheduled candidates. Public reads and writes must also verify
-- publication, assignment, conflicts and the current appointment revision.
create function app.gym_managed_appointment_candidate_times(
  appointment app.gym_managed_appointments,
  local_day date,
  reference_time timestamptz
)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql stable
set search_path = ''
as $$
  with effective_windows as (
    select coalesce(
      (
        select entry->'windows'
        from jsonb_array_elements(appointment.date_overrides) as dates(entry)
        where entry->>'date' = local_day::text
      ),
      (
        select coalesce(jsonb_agg(entry), '[]'::jsonb)
        from jsonb_array_elements(appointment.weekly_windows) as days(entry)
        where (entry->>'weekday')::integer = extract(isodow from local_day)
      )
    ) as windows
    where local_day between
      (reference_time at time zone 'Europe/Berlin')::date and
      (reference_time at time zone 'Europe/Berlin')::date + 29
  ),
  local_candidates as (
    select
      local_day::timestamp + make_interval(mins => minute_of_day) as local_start,
      local_day::timestamp + make_interval(mins => minute_of_day + appointment.duration_minutes) as local_end
    from effective_windows
    cross join lateral jsonb_to_recordset(windows) as hours("startMinute" integer, "endMinute" integer)
    cross join lateral generate_series(hours."startMinute", hours."endMinute" - appointment.duration_minutes, 15)
      as quarter(minute_of_day)
  ),
  candidates as (
    select
      local_start,
      local_end,
      local_start at time zone 'Europe/Berlin' as start_instant,
      local_end at time zone 'Europe/Berlin' as end_instant
    from local_candidates
  )
  select start_instant, end_instant
  from candidates
  where start_instant > reference_time
    and end_instant - start_instant = make_interval(mins => appointment.duration_minutes)
    and app.coach_local_time_is_unambiguous(local_start, 'Europe/Berlin')
    and app.coach_local_time_is_unambiguous(local_end, 'Europe/Berlin')
  order by start_instant
$$;

alter function app.gym_managed_appointment_candidate_times(
  app.gym_managed_appointments, date, timestamptz
) owner to app_owner;
revoke all on function app.gym_managed_appointment_candidate_times(
  app.gym_managed_appointments, date, timestamptz
) from public, anon, authenticated, service_role, app_runtime;
