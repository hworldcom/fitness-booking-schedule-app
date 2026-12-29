-- The website needs six events for one published coach, regardless of directory size.
-- Slugs are unique and derived from UUIDs. Filter classes before limiting the page.
create function app.public_coach_events(requested_slug text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  dataset uuid;
  coach uuid;
  checked_at timestamptz := clock_timestamp();
  previous_flag text := current_setting('app.group_session_management', true);
  card record;
  entries jsonb := '[]'::jsonb;
begin
  perform app.group_session_flags(true);
  select id into dataset from app.demo_runs
    where status = 'active' and catalogue_visibility = 'public';
  select profile_id into coach from app.coach_profiles
    where run_id = dataset and public_slug = requested_slug;

  if coach is not null and app.group_coach_enabled(dataset, coach, true) then
    for card in
      select g.id, g.decision_deadline_at
      from app.coach_group_sessions g
      where g.run_id = dataset and g.coach_profile_id = coach
        and g.status in ('open', 'confirmed') and g.starts_at > checked_at
        and (g.status = 'confirmed' or g.decision_deadline_at > checked_at)
        and (g.audience = 'everyone' or app.viewer_can_access_coach_community(dataset, coach))
        and g.session_type_snapshot->>'format' is distinct from 'group'
        and not exists (select from app.coach_group_series s where s.id = g.id)
        and not exists (select from app.coach_group_series_occurrences o where o.occurrence_id = g.id)
      order by g.starts_at, g.slug collate "C"
      limit 6
    loop
      if card.decision_deadline_at <= checked_at then
        perform app.group_reconcile_session(card.id);
      end if;
      entries := entries || jsonb_build_array(jsonb_build_object(
        'item', app.group_session_projection(card.id, null)));
    end loop;
  end if;
  perform set_config('app.group_session_management', coalesce(previous_flag, 'off'), true);
  return app.group_page(entries, 6);
end;
$$;
alter function app.public_coach_events(text) owner to app_owner;
revoke all on function app.public_coach_events(text) from public;
grant execute on function app.public_coach_events(text) to app_runtime;
