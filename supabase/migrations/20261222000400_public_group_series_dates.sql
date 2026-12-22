-- MOV-442. Read the eligible sibling dates of an exact visible occurrence.
create function app.public_group_series_dates(requested_slug text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prior_group text := coalesce(current_setting('app.group_session_management', true), '');
  checked_at timestamptz := statement_timestamp();
  dates jsonb;
begin
  if requested_slug is null or requested_slug !~ '^group-[a-f0-9]{32}$' then
    return '[]'::jsonb;
  end if;

  perform app.group_session_flags(true);
  with anchor as (
    select g.run_id, g.coach_profile_id, coalesce(o.series_id, s.id) as series_id
    from app.coach_group_sessions g
    join app.demo_runs r on r.id = g.run_id
      and r.status = 'active' and r.catalogue_visibility = 'public'
    left join app.coach_group_series_occurrences o on o.occurrence_id = g.id
    left join app.coach_group_series s on s.id = g.id
    where g.slug = requested_slug and g.status <> 'draft'
      and (g.audience = 'everyone' or app.viewer_can_access_coach_community(g.run_id, g.coach_profile_id))
      and app.group_coach_enabled(g.run_id, g.coach_profile_id, true)
  ), upcoming as (
    select g.slug, g.starts_at, g.ends_at
    from anchor a
    cross join lateral (
      select a.series_id as id
      union all
      select o.occurrence_id from app.coach_group_series_occurrences o
      where o.series_id = a.series_id
    ) ids
    join app.coach_group_sessions g on g.id = ids.id
      and g.run_id = a.run_id and g.coach_profile_id = a.coach_profile_id
    where g.status in ('open', 'confirmed') and g.starts_at > checked_at
      and (g.status = 'confirmed' or g.decision_deadline_at > checked_at)
      and (g.audience = 'everyone' or app.viewer_can_access_coach_community(g.run_id, g.coach_profile_id))
    order by g.starts_at, g.slug
    limit 84
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'slug', slug, 'startsAt', starts_at, 'endsAt', ends_at
  ) order by starts_at, slug), '[]'::jsonb) into dates
  from upcoming;

  perform set_config('app.group_session_management', prior_group, true);
  return dates;
end;
$$;
alter function app.public_group_series_dates(text) owner to app_owner;
revoke all on function app.public_group_series_dates(text) from public, anon, authenticated, service_role;
grant execute on function app.public_group_series_dates(text) to app_runtime;
