-- MOV-441. Weekly series reuse the same dated booking and publication authority.
create table app.coach_group_series (
  id uuid primary key references app.coach_group_sessions(id) on delete cascade,
  weekdays smallint[] not null,
  until_date date not null,
  deadline_hours integer not null check (deadline_hours in (1, 6, 24, 48)),
  check (cardinality(weekdays) between 1 and 7 and weekdays <@ array[1,2,3,4,5,6,7]::smallint[])
);

create table app.coach_group_series_occurrences (
  occurrence_id uuid primary key references app.coach_group_sessions(id) on delete cascade,
  series_id uuid not null references app.coach_group_series(id) on delete cascade,
  occurrence_date date not null,
  unique (series_id, occurrence_date),
  check (occurrence_id <> series_id)
);

alter table app.coach_group_series owner to app_owner;
alter table app.coach_group_series_occurrences owner to app_owner;
alter table app.coach_group_series enable row level security;
alter table app.coach_group_series force row level security;
alter table app.coach_group_series_occurrences enable row level security;
alter table app.coach_group_series_occurrences force row level security;
revoke all on app.coach_group_series, app.coach_group_series_occurrences from public, anon, authenticated, service_role, app_runtime;
create policy coach_group_series_owner on app.coach_group_series to app_owner using (true) with check (true);
create policy coach_group_occurrence_owner on app.coach_group_series_occurrences to app_owner using (true) with check (true);

alter function app.group_session_projection(uuid, uuid) rename to group_session_projection_before_series;
create function app.group_session_projection(requested_id uuid, actor uuid default null) returns jsonb
language sql stable set search_path = '' as $$
  select base.value ||
    jsonb_build_object('audience', g.audience,
      'canJoin', (base.value->>'canJoin')::boolean
        and (g.audience = 'everyone' or app.viewer_can_access_coach_community(g.run_id, g.coach_profile_id))) ||
    case
      when s.id is not null then jsonb_build_object('seriesId', s.id, 'recurrence',
        jsonb_build_object('weekdays', s.weekdays, 'until', s.until_date, 'deadlineHours', s.deadline_hours))
      when o.series_id is not null then jsonb_build_object('seriesId', o.series_id)
      else '{}'::jsonb
    end
  from app.coach_group_sessions g
  cross join lateral (select app.group_session_projection_before_series(requested_id, actor) as value offset 0) base
  left join app.coach_group_series s on s.id = g.id
  left join app.coach_group_series_occurrences o on o.occurrence_id = g.id
  where g.id = requested_id;
$$;
alter function app.group_session_projection(uuid, uuid) owner to app_owner;
revoke all on function app.group_session_projection(uuid, uuid) from public, anon, authenticated, service_role, app_runtime;

alter function app.group_session_command(text, jsonb) rename to group_session_command_before_series;
revoke execute on function app.group_session_command_before_series(text, jsonb) from app_runtime;
create function app.group_session_command(action text, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  response jsonb;
  rule jsonb := args->'recurrence';
  selected_days smallint[];
  last_date date;
  first_date date;
  lead integer;
  target uuid;
  actor uuid;
  dataset uuid;
  original app.coach_group_series;
  prior_group text := coalesce(current_setting('app.group_session_management', true), '');
  existing app.coach_group_sessions;
  provided_rule boolean := args ? 'recurrence';
  requested_audience text := args->>'audience';
begin
  if action not in ('save-draft', 'detail', 'join')
    or (action = 'save-draft' and not provided_rule and not (args ? 'audience')) then
    return app.group_session_command_before_series(action, args);
  end if;
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'group series access unavailable' using errcode = 'P0001';
  end if;
  actor := current_setting('app.current_profile_id')::uuid;
  dataset := current_setting('app.current_run_id')::uuid;
  target := (args->>'id')::uuid;
  if action = 'save-draft' then perform app.group_schedule_lock(dataset, actor); end if;
  perform set_config('app.group_session_management', 'on', true);
  select * into existing from app.coach_group_sessions where id = target and run_id = dataset;
  if action in ('detail', 'join') then
    if existing.audience = 'community' and not app.viewer_can_access_coach_community(dataset, existing.coach_profile_id)
      and not exists (select 1 from app.coach_group_registrations r where r.run_id = dataset
        and r.session_id = target and r.athlete_profile_id = actor
        and (action = 'detail' or r.id = (args->>'registrationId')::uuid)) then
      raise exception 'group session is unavailable' using errcode = 'P0001';
    end if;
    perform set_config('app.group_session_management', prior_group, true);
    return app.group_session_command_before_series(action, args);
  end if;
  if existing.coach_profile_id = actor then
    select * into original from app.coach_group_series where id = target;
  end if;
  perform set_config('app.group_session_management', prior_group, true);
  if args ? 'audience' and (requested_audience is null or requested_audience not in ('everyone', 'community')) then
    raise exception 'invalid group audience' using errcode = 'P0001';
  end if;

  if provided_rule and rule is distinct from 'null'::jsonb then
    if jsonb_typeof(rule) is distinct from 'object' or rule - array['weekdays','until','deadlineHours'] <> '{}'::jsonb
      or jsonb_typeof(rule->'weekdays') is distinct from 'array' or jsonb_array_length(rule->'weekdays') not between 1 and 7
      or coalesce(rule->>'until','') !~ '^\d{4}-\d{2}-\d{2}$'
      or coalesce(rule->>'deadlineHours','') not in ('1','6','24','48') then
      raise exception 'invalid group series rule' using errcode = 'P0001';
    end if;
    selected_days := array(select distinct value::smallint from jsonb_array_elements_text(rule->'weekdays') order by value::smallint);
    last_date := (rule->>'until')::date;
    lead := (rule->>'deadlineHours')::integer;
    first_date := ((args->>'startsAt')::timestamptz at time zone 'Europe/Berlin')::date;
    if first_date is null or last_date - first_date not between 0 and 83
      or not (extract(isodow from first_date)::smallint = any(selected_days))
      or ((args->>'endsAt')::timestamptz at time zone 'Europe/Berlin')::date is distinct from first_date
      or (args->>'decisionDeadlineAt')::timestamptz is distinct from (args->>'startsAt')::timestamptz - make_interval(hours => lead) then
      raise exception 'invalid group series dates' using errcode = 'P0001';
    end if;
  end if;

  if args->>'expectedRevision' is null and existing.id is not null and existing.coach_profile_id = actor
    and ((provided_rule and (original.weekdays, original.until_date, original.deadline_hours)
      is distinct from (selected_days, last_date, lead))
      or (requested_audience is not null and requested_audience is distinct from existing.audience)) then
    raise exception 'group draft altered retry' using errcode = 'P0001';
  end if;

  response := app.group_session_command_before_series(action, args - array['recurrence', 'audience']);
  if response->>'outcome' <> 'saved' then return response; end if;
  if provided_rule then
    if rule = 'null'::jsonb then
      delete from app.coach_group_series where id = target;
    else
      insert into app.coach_group_series(id, weekdays, until_date, deadline_hours)
        values(target, selected_days, last_date, lead)
        on conflict (id) do update set weekdays = excluded.weekdays, until_date = excluded.until_date, deadline_hours = excluded.deadline_hours;
    end if;
  end if;
  perform set_config('app.group_session_management', 'on', true);
  if requested_audience is not null then
    update app.coach_group_sessions set audience = requested_audience
      where id = target and run_id = dataset and coach_profile_id = actor and audience <> requested_audience;
  end if;
  response := jsonb_set(response, '{session}', app.group_session_projection(target, actor));
  perform set_config('app.group_session_management', prior_group, true);
  return response;
end;
$$;
alter function app.group_session_command(text, jsonb) owner to app_owner;
revoke all on function app.group_session_command(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function app.group_session_command(text, jsonb) to app_runtime;

alter function app.publish_group_session(uuid, integer) rename to publish_group_session_before_series;
revoke execute on function app.publish_group_session_before_series(uuid, integer) from app_runtime;
create function app.publish_group_session(requested_id uuid, expected_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  dataset uuid;
  actor uuid;
  root app.coach_group_sessions;
  series app.coach_group_series;
  first_date date;
  training_day date;
  occurrence uuid;
  occurrence_start timestamptz;
  occurrence_end timestamptz;
  response jsonb;
  reason text;
  draft jsonb;
  prior_group text := coalesce(current_setting('app.group_session_management', true), '');
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'group series access unavailable' using errcode = 'P0001';
  end if;
  dataset := current_setting('app.current_run_id')::uuid;
  actor := current_setting('app.current_profile_id')::uuid;
  perform app.group_schedule_lock(dataset, actor);
  perform set_config('app.group_session_management', 'on', true);
  select g.* into root from app.coach_group_sessions g
    where g.id = requested_id and g.run_id = dataset and g.coach_profile_id = actor;
  perform set_config('app.group_session_management', prior_group, true);
  select * into series from app.coach_group_series where id = root.id;
  if series.id is null or root.status <> 'draft' then
    return app.publish_group_session_before_series(requested_id, expected_revision);
  end if;

  first_date := (root.starts_at at time zone 'Europe/Berlin')::date;
  if series.until_date - first_date not between 0 and 83
    or not (extract(isodow from first_date)::smallint = any(series.weekdays)) then
    raise exception 'invalid group series dates' using errcode = 'P0001';
  end if;

  begin
    response := app.publish_group_session_before_series(requested_id, expected_revision);
    if response->>'outcome' is distinct from 'published' then return response; end if;
    for training_day in
      select first_date + n from generate_series(1, series.until_date - first_date) n
      where extract(isodow from first_date + n)::smallint = any(series.weekdays)
      order by n
    loop
      occurrence := gen_random_uuid();
      if not app.coach_local_time_is_unambiguous(training_day + (root.starts_at at time zone 'Europe/Berlin')::time, 'Europe/Berlin')
        or not app.coach_local_time_is_unambiguous(training_day + (root.ends_at at time zone 'Europe/Berlin')::time, 'Europe/Berlin') then
        reason := 'invalid';
        raise exception 'ambiguous group series time' using errcode = 'P0004';
      end if;
      occurrence_start := (training_day + (root.starts_at at time zone 'Europe/Berlin')::time) at time zone 'Europe/Berlin';
      occurrence_end := (training_day + (root.ends_at at time zone 'Europe/Berlin')::time) at time zone 'Europe/Berlin';
      draft := jsonb_build_object(
        'id', occurrence, 'expectedRevision', null, 'title', root.title, 'description', root.description,
        'discipline', root.discipline, 'intendedLevel', root.intended_level, 'locationId', root.training_location_id,
        'startsAt', occurrence_start, 'endsAt', occurrence_end,
        'decisionDeadlineAt', occurrence_start - make_interval(hours => series.deadline_hours),
        'minimumParticipants', root.minimum_participants, 'maximumParticipants', root.maximum_participants,
        'priceCents', root.price_cents
      );
      if root.session_type_id is not null then
        draft := draft || jsonb_build_object('sessionTypeId', root.session_type_id, 'sessionTypeRevision', root.session_type_snapshot->'revision');
      end if;
      response := app.group_session_command_before_series('save-draft', draft);
      if response->>'outcome' is distinct from 'saved' then
        reason := coalesce(response->>'reason', 'unavailable');
        raise exception 'group series draft was refused' using errcode = 'P0004';
      end if;
      if root.audience = 'community' then
        perform set_config('app.group_session_management', 'on', true);
        update app.coach_group_sessions set audience = root.audience where id = occurrence;
        perform set_config('app.group_session_management', prior_group, true);
      end if;
      insert into app.coach_group_series_occurrences values (occurrence, requested_id, training_day);
      response := app.publish_group_session_before_series(occurrence, (response->'session'->>'revision')::integer);
      if response->>'outcome' is distinct from 'published' then
        reason := coalesce(response->>'reason', 'unavailable');
        raise exception 'group series publication was refused' using errcode = 'P0004';
      end if;
    end loop;
  exception when sqlstate 'P0004' then
    perform set_config('app.group_session_management', 'on', true);
    response := jsonb_build_object('outcome', 'conflict', 'reason', reason, 'session', app.group_session_projection(requested_id, actor));
    perform set_config('app.group_session_management', prior_group, true);
    return response;
  end;

  perform set_config('app.group_session_management', 'on', true);
  response := jsonb_build_object('outcome', 'published', 'reason', null, 'session', app.group_session_projection(requested_id, actor));
  perform set_config('app.group_session_management', prior_group, true);
  return response;
end;
$$;
alter function app.publish_group_session(uuid, integer) owner to app_owner;
revoke all on function app.publish_group_session(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function app.publish_group_session(uuid, integer) to app_runtime;
