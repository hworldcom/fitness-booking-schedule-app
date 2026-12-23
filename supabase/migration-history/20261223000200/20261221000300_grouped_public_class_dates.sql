-- MOV-442. Apply date filters before grouping, then page the representative cards.
create function app.grouped_public_group_sessions(args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  dataset uuid;
  requested_week date;
  after_at timestamptz;
  after_id uuid;
  checked_at timestamptz := clock_timestamp();
  card record;
  item jsonb;
  entries jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(args) is distinct from 'object' or pg_column_size(args) > 16384
    or coalesce(char_length(args->>'location'),0) > 160 then
    raise exception 'group filters are invalid' using errcode = 'P0001';
  end if;
  if args->>'week' is not null then
    if args->>'week' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid group week' using errcode = 'P0001'; end if;
    requested_week := (args->>'week')::date;
    if extract(isodow from requested_week) <> 1 then raise exception 'invalid group week' using errcode = 'P0001'; end if;
  end if;
  perform app.group_session_flags(true);
  select id into dataset from app.demo_runs where status = 'active' and catalogue_visibility = 'public';
  after_at := (args->'after'->>'at')::timestamptz;
  after_id := (args->'after'->>'id')::uuid;
  if (after_at is null) <> (after_id is null) or (after_at is not null and not isfinite(after_at)) then
    raise exception 'group cursor is invalid' using errcode = 'P0001';
  end if;

  for card in
    with matched as materialized (
      select g.id, g.slug, g.starts_at, g.ends_at, g.decision_deadline_at, coalesce(o.series_id, s.id) series_id
      from app.coach_group_sessions g
      left join app.coach_group_series_occurrences o on o.occurrence_id = g.id
      left join app.coach_group_series s on s.id = g.id
      where g.run_id = dataset and g.status in ('open', 'confirmed') and g.starts_at > checked_at
        and (g.status = 'confirmed' or g.decision_deadline_at > checked_at)
        and (g.audience = 'everyone' or app.viewer_can_access_coach_community(g.run_id, g.coach_profile_id))
        and app.group_coach_enabled(g.run_id, g.coach_profile_id, true)
        and (requested_week is null or (
          g.starts_at >= requested_week::timestamp at time zone 'Europe/Berlin' and
          g.starts_at < (requested_week + 7)::timestamp at time zone 'Europe/Berlin'))
        and (nullif(args->>'sessionTypeId', '') is null or g.session_type_id = (args->>'sessionTypeId')::uuid)
        and (nullif(args->>'discipline', '') is null or g.discipline = args->>'discipline')
        and strpos(lower(g.venue_snapshot->>'name' || ' ' || (g.venue_snapshot->>'label')), lower(coalesce(args->>'location', ''))) > 0
    ), first_dates as (
      select distinct on (coalesce(series_id, id)) *
      from matched order by coalesce(series_id, id), starts_at, id
    )
    select f.*, case when f.series_id is null then null else (
      select jsonb_agg(jsonb_build_object('startsAt', d.starts_at, 'endsAt', d.ends_at, 'slug', d.slug) order by d.starts_at, d.id)
      from (select id, slug, starts_at, ends_at from matched where series_id = f.series_id order by starts_at, id limit 7) d
    ) end as dates
    from first_dates f
    where after_at is null or (f.starts_at, f.id) > (after_at, after_id)
    order by f.starts_at, f.id limit 21
  loop
    if card.decision_deadline_at <= checked_at then perform app.group_reconcile_session(card.id); end if;
    item := app.group_session_projection(card.id, null);
    if card.dates is not null then item := item || jsonb_build_object('seriesDates', card.dates); end if;
    entries := entries || jsonb_build_array(jsonb_build_object('item', item,
      'cursor', jsonb_build_object('at', card.starts_at, 'id', card.id)));
  end loop;
  perform app.group_session_flags(false);
  return app.group_page(entries, 20);
end;
$$;
alter function app.grouped_public_group_sessions(jsonb) owner to app_owner;
revoke all on function app.grouped_public_group_sessions(jsonb) from public, anon, authenticated, service_role;
grant execute on function app.grouped_public_group_sessions(jsonb) to app_runtime;

-- Retire the older list path and apply the same audience rule to direct links.
create or replace function app.public_group_sessions(action text, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  candidate app.coach_group_sessions;
  result jsonb;
  prior_group text := coalesce(current_setting('app.group_session_management', true), '');
begin
  if action = 'list' then return app.grouped_public_group_sessions(args); end if;
  if action is distinct from 'detail' or jsonb_typeof(args) is distinct from 'object'
    or pg_column_size(args) > 16384 then
    raise exception 'group request is unavailable' using errcode = 'P0001';
  end if;
  perform app.group_session_flags(true);
  select g.* into candidate from app.coach_group_sessions g
    join app.demo_runs r on r.id = g.run_id and r.status = 'active' and r.catalogue_visibility = 'public'
    where g.slug = args->>'slug' and g.status <> 'draft'
      and (g.audience = 'everyone' or app.viewer_can_access_coach_community(g.run_id, g.coach_profile_id))
      and app.group_coach_enabled(g.run_id, g.coach_profile_id, true);
  if found then
    perform app.group_reconcile_session(candidate.id);
    result := app.group_session_projection(candidate.id, null);
  end if;
  perform set_config('app.group_session_management', prior_group, true);
  return jsonb_build_object('session', result);
end;
$$;
