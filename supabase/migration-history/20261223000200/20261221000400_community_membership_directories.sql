-- MOV-452. Explicit communities replace the legacy request workflow.
create index coach_community_member_lookup
on app.coach_community_memberships (run_id, member_profile_id, coach_profile_id) where active;

create function app.current_joined_communities(after_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  dataset uuid;
  viewer uuid;
  previous_group text := coalesce(current_setting('app.group_session_management', true), '');
  result jsonb;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community access unavailable' using errcode = '42501';
  end if;
  dataset := current_setting('app.current_run_id')::uuid;
  viewer := current_setting('app.current_profile_id')::uuid;
  perform set_config('app.group_session_management', 'on', true);
  with matching as materialized (
    select m.coach_profile_id id, m.revision, c.public_slug slug,
      case when app.coach_website_is_public(dataset, m.coach_profile_id) then p.display_name end name
    from app.coach_community_memberships m
    join app.coach_profiles c on (c.run_id, c.profile_id) = (m.run_id, m.coach_profile_id)
    join app.profiles p on p.id = m.coach_profile_id
    where m.run_id = dataset and m.member_profile_id = viewer and m.active
      and (after_id is null or m.coach_profile_id > after_id)
    order by m.coach_profile_id
    limit 21
  ), page as (select * from matching order by id limit 20)
  select jsonb_build_object('items', coalesce(jsonb_agg(to_jsonb(page) order by page.id), '[]'::jsonb),
    'nextCursor', case when (select count(*) from matching) = 21 then (select id from page order by id desc limit 1) end)
  into result from page;
  perform set_config('app.group_session_management', previous_group, true);
  return result;
end;
$$;
alter function app.current_joined_communities(uuid) owner to app_owner;
revoke all on function app.current_joined_communities(uuid) from public, anon, authenticated, service_role;
grant execute on function app.current_joined_communities(uuid) to app_runtime;

create function app.current_owned_community_members(after_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  dataset uuid;
  host uuid;
  previous_group text := coalesce(current_setting('app.group_session_management', true), '');
  result jsonb;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community access unavailable' using errcode = '42501';
  end if;
  dataset := current_setting('app.current_run_id')::uuid;
  host := current_setting('app.current_profile_id')::uuid;
  perform set_config('app.group_session_management', 'on', true);
  if not app.group_coach_enabled(dataset, host, false) then
    raise exception 'community access unavailable' using errcode = '42501';
  end if;
  with matching as materialized (
    select m.member_profile_id id, p.display_name name
    from app.coach_community_memberships m
    join app.demo_run_participants participant
      on (participant.run_id, participant.profile_id) = (m.run_id, m.member_profile_id)
    join app.profiles p on p.id = m.member_profile_id
    where m.run_id = dataset and m.coach_profile_id = host and m.active
      and participant.status = 'active' and p.record_source = 'user' and p.claimed_at is not null
      and (after_id is null or m.member_profile_id > after_id)
    order by m.member_profile_id
    limit 21
  ), page as (select * from matching order by id limit 20)
  select jsonb_build_object('items', coalesce(jsonb_agg(to_jsonb(page) order by page.id), '[]'::jsonb),
    'nextCursor', case when (select count(*) from matching) = 21 then (select id from page order by id desc limit 1) end)
  into result from page;
  perform set_config('app.group_session_management', previous_group, true);
  return result;
end;
$$;
alter function app.current_owned_community_members(uuid) owner to app_owner;
revoke all on function app.current_owned_community_members(uuid) from public, anon, authenticated, service_role;
grant execute on function app.current_owned_community_members(uuid) to app_runtime;

revoke execute on function app.send_coach_athlete_connection(uuid, uuid, uuid) from app_runtime;
alter function app.decide_coach_athlete_connection(uuid, text) rename to decide_retired_connection;
revoke execute on function app.decide_retired_connection(uuid, text) from app_runtime;

-- A stale client can revoke past permission but cannot create or accept a request.
create function app.decide_coach_athlete_connection(requested_id uuid, requested_action text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if requested_action is distinct from 'disconnect' then
    raise exception 'connection requests have ended' using errcode = '42501';
  end if;
  return app.decide_retired_connection(requested_id, requested_action);
end;
$$;
alter function app.decide_coach_athlete_connection(uuid, text) owner to app_owner;
revoke all on function app.decide_coach_athlete_connection(uuid, text) from public, anon, authenticated, service_role;
grant execute on function app.decide_coach_athlete_connection(uuid, text) to app_runtime;
