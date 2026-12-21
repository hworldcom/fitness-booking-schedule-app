-- MOV-440. Community access needs host approval. Following has its own state.
alter table app.coach_community_memberships
  add column request_status text check (request_status in ('pending', 'declined')),
  add column last_intent text check (last_intent in ('request', 'withdraw', 'leave', 'approve', 'decline')),
  add constraint approved_membership_has_no_request check (not active or request_status is null);

create index coach_community_pending_lookup on app.coach_community_memberships
  (run_id, coach_profile_id, member_profile_id) where request_status = 'pending';

create table app.coach_community_follows (
  run_id uuid not null,
  coach_profile_id uuid not null,
  follower_profile_id uuid not null,
  active boolean not null,
  revision integer not null check (revision between 1 and 2147483646),
  last_operation uuid not null,
  primary key (run_id, coach_profile_id, follower_profile_id),
  foreign key (run_id, coach_profile_id) references app.coach_profiles(run_id, profile_id) on delete cascade,
  foreign key (run_id, follower_profile_id) references app.demo_run_participants(run_id, profile_id) on delete cascade,
  check (coach_profile_id <> follower_profile_id)
);
alter table app.coach_community_follows owner to app_owner;
alter table app.coach_community_follows enable row level security;
alter table app.coach_community_follows force row level security;
revoke all on app.coach_community_follows from public, anon, authenticated, service_role, app_runtime;
create policy coach_community_follows_owner on app.coach_community_follows to app_owner using (true) with check (true);
create index coach_community_follower_lookup on app.coach_community_follows
  (run_id, follower_profile_id, coach_profile_id) where active;

create or replace function app.current_coach_community_membership(
  requested_slug text, intent text, expected_revision integer, operation_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dataset uuid;
  viewer uuid;
  host uuid;
  membership app.coach_community_memberships;
  following app.coach_community_follows;
  operation text := case when intent = 'join' then 'request' else intent end;
  next_request text;
  previous_social text := coalesce(current_setting('app.coach_social_management', true), '');
begin
  if requested_slug is null or requested_slug !~ '^[a-z0-9][a-z0-9-]{0,95}$'
    or operation is null or operation not in ('status', 'request', 'withdraw', 'leave', 'follow', 'unfollow')
    or (operation = 'status' and (expected_revision is not null or operation_id is not null))
    or (operation <> 'status' and (operation_id is null or expected_revision is null or expected_revision not between 0 and 2147483646))
    or not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community access unavailable' using errcode = '42501';
  end if;

  dataset := current_setting('app.current_run_id')::uuid;
  viewer := current_setting('app.current_profile_id')::uuid;
  perform set_config('app.coach_social_management', 'on', true);
  select c.profile_id into host from app.coach_profiles c
    where c.run_id = dataset and c.public_slug = requested_slug;
  perform set_config('app.coach_social_management', previous_social, true);
  if host is null then return jsonb_build_object('status', 'unavailable'); end if;
  if host = viewer then return jsonb_build_object('status', 'owner'); end if;
  if operation <> 'status' then
    perform pg_advisory_xact_lock(hashtextextended(dataset::text || ':coach-community:' || host::text || ':' || viewer::text, 0));
    if not app.authorized_actor_context_valid(viewer, dataset, null) then
      return jsonb_build_object('status', 'unavailable');
    end if;
  end if;
  if operation in ('status', 'request', 'follow') and not app.coach_website_is_public(dataset, host) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  select m.* into membership from app.coach_community_memberships m
    where (m.run_id, m.coach_profile_id, m.member_profile_id) = (dataset, host, viewer);
  select f.* into following from app.coach_community_follows f
    where (f.run_id, f.coach_profile_id, f.follower_profile_id) = (dataset, host, viewer);

  if operation in ('follow', 'unfollow') then
    if following.last_operation = operation_id then
      if following.revision <> expected_revision + 1 or following.active <> (operation = 'follow') then
        return jsonb_build_object('status', 'conflict');
      end if;
    elsif coalesce(following.revision, 0) <> expected_revision then
      return jsonb_build_object('status', 'conflict');
    elsif coalesce(following.active, false) <> (operation = 'follow') then
      insert into app.coach_community_follows as f
        (run_id, coach_profile_id, follower_profile_id, active, revision, last_operation)
      values (dataset, host, viewer, operation = 'follow', 1, operation_id)
      on conflict (run_id, coach_profile_id, follower_profile_id) do update
        set active = excluded.active, revision = f.revision + 1, last_operation = excluded.last_operation
      returning * into following;
    end if;
  elsif operation <> 'status' then
    if membership.last_operation = operation_id then
      if membership.last_expected_revision <> expected_revision
        or coalesce(membership.last_intent, case when not membership.active then 'leave' end) is distinct from operation then
        return jsonb_build_object('status', 'conflict');
      end if;
    elsif coalesce(membership.revision, 0) <> expected_revision
      or (operation = 'request' and (membership.active or membership.request_status = 'pending'))
      or (operation = 'withdraw' and membership.request_status is distinct from 'pending')
      or (operation = 'leave' and membership.active is distinct from true) then
      return jsonb_build_object('status', 'conflict');
    else
      next_request := case when operation = 'request' then 'pending' end;
      insert into app.coach_community_memberships as m
        (run_id, coach_profile_id, member_profile_id, active, revision, last_expected_revision,
         last_operation, request_status, last_intent)
      values (dataset, host, viewer, false, 1, 0, operation_id, next_request, operation)
      on conflict (run_id, coach_profile_id, member_profile_id) do update
        set active = false, revision = m.revision + 1, last_expected_revision = m.revision,
            last_operation = excluded.last_operation, request_status = excluded.request_status,
            last_intent = excluded.last_intent, updated_at = clock_timestamp()
      returning * into membership;
    end if;
  end if;

  return jsonb_build_object('status', 'ready', 'revision', coalesce(membership.revision, 0),
    'member', coalesce(membership.active, false), 'requestStatus', membership.request_status,
    'following', coalesce(following.active, false), 'followRevision', coalesce(following.revision, 0));
end;
$$;

create function app.decide_community_request(
  requested_member uuid, decision text, expected_revision integer, operation_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dataset uuid;
  host uuid;
  membership app.coach_community_memberships;
  previous_group text := coalesce(current_setting('app.group_session_management', true), '');
  eligible boolean;
begin
  if requested_member is null or decision is null or decision not in ('approve', 'decline')
    or expected_revision is null or expected_revision not between 1 and 2147483646 or operation_id is null
    or not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community decision unavailable' using errcode = '42501';
  end if;
  dataset := current_setting('app.current_run_id')::uuid;
  host := current_setting('app.current_profile_id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended(dataset::text || ':coach-community:' || host::text || ':' || requested_member::text, 0));

  perform set_config('app.group_session_management', 'on', true);
  eligible := app.authorized_actor_context_valid(host, dataset, null)
    and app.coach_website_is_public(dataset, host)
    and exists (
      select 1 from app.demo_run_participants p join app.profiles profile on profile.id = p.profile_id
      where p.run_id = dataset and p.profile_id = requested_member and p.status = 'active'
        and profile.claimed_at is not null and profile.record_source = 'user'
    );
  perform set_config('app.group_session_management', previous_group, true);
  if not eligible then return jsonb_build_object('status', 'forbidden'); end if;

  select m.* into membership from app.coach_community_memberships m
    where (m.run_id, m.coach_profile_id, m.member_profile_id) = (dataset, host, requested_member);
  if membership.last_operation = operation_id then
    if membership.last_expected_revision = expected_revision and membership.last_intent = decision
      then return jsonb_build_object('status', 'saved'); end if;
    return jsonb_build_object('status', 'conflict');
  end if;
  if membership.request_status is distinct from 'pending' or membership.revision is distinct from expected_revision then
    return jsonb_build_object('status', 'conflict');
  end if;

  update app.coach_community_memberships m
  set active = decision = 'approve',
      request_status = case when decision = 'decline' then 'declined' end,
      last_expected_revision = m.revision, revision = m.revision + 1,
      last_operation = operation_id, last_intent = decision, updated_at = clock_timestamp()
  where (m.run_id, m.coach_profile_id, m.member_profile_id) = (dataset, host, requested_member);
  return jsonb_build_object('status', 'saved');
end;
$$;
alter function app.decide_community_request(uuid, text, integer, uuid) owner to app_owner;
revoke all on function app.decide_community_request(uuid, text, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function app.decide_community_request(uuid, text, integer, uuid) to app_runtime;

create function app.current_owned_community_requests(after_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  dataset uuid;
  host uuid;
  previous_group text := coalesce(current_setting('app.group_session_management', true), '');
  result jsonb;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community requests unavailable' using errcode = '42501';
  end if;
  dataset := current_setting('app.current_run_id')::uuid;
  host := current_setting('app.current_profile_id')::uuid;
  perform set_config('app.group_session_management', 'on', true);
  if not app.group_coach_enabled(dataset, host, false) then
    raise exception 'community requests unavailable' using errcode = '42501';
  end if;
  with matching as materialized (
    select m.member_profile_id id, p.display_name name, m.revision
    from app.coach_community_memberships m
    join app.demo_run_participants participant
      on (participant.run_id, participant.profile_id) = (m.run_id, m.member_profile_id)
    join app.profiles p on p.id = m.member_profile_id
    where m.run_id = dataset and m.coach_profile_id = host and m.request_status = 'pending'
      and participant.status = 'active' and p.record_source = 'user' and p.claimed_at is not null
      and (after_id is null or m.member_profile_id > after_id)
    order by m.member_profile_id limit 21
  ), page as (select * from matching order by id limit 20)
  select jsonb_build_object('items', coalesce(jsonb_agg(to_jsonb(page) order by page.id), '[]'::jsonb),
    'nextCursor', case when (select count(*) from matching) = 21 then (select id from page order by id desc limit 1) end)
  into result from page;
  perform set_config('app.group_session_management', previous_group, true);
  return result;
end;
$$;
alter function app.current_owned_community_requests(uuid) owner to app_owner;
revoke all on function app.current_owned_community_requests(uuid) from public, anon, authenticated, service_role;
grant execute on function app.current_owned_community_requests(uuid) to app_runtime;

create function app.current_followed_communities(after_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  dataset uuid;
  viewer uuid;
  previous_group text := coalesce(current_setting('app.group_session_management', true), '');
  result jsonb;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'following unavailable' using errcode = '42501';
  end if;
  dataset := current_setting('app.current_run_id')::uuid;
  viewer := current_setting('app.current_profile_id')::uuid;
  perform set_config('app.group_session_management', 'on', true);
  with matching as materialized (
    select f.coach_profile_id id, f.revision, c.public_slug slug,
      case when app.coach_website_is_public(dataset, f.coach_profile_id) then p.display_name end name
    from app.coach_community_follows f
    join app.coach_profiles c on (c.run_id, c.profile_id) = (f.run_id, f.coach_profile_id)
    join app.profiles p on p.id = f.coach_profile_id
    where f.run_id = dataset and f.follower_profile_id = viewer and f.active
      and (after_id is null or f.coach_profile_id > after_id)
    order by f.coach_profile_id limit 21
  ), page as (select * from matching order by id limit 20)
  select jsonb_build_object('items', coalesce(jsonb_agg(to_jsonb(page) order by page.id), '[]'::jsonb),
    'nextCursor', case when (select count(*) from matching) = 21 then (select id from page order by id desc limit 1) end)
  into result from page;
  perform set_config('app.group_session_management', previous_group, true);
  return result;
end;
$$;
alter function app.current_followed_communities(uuid) owner to app_owner;
revoke all on function app.current_followed_communities(uuid) from public, anon, authenticated, service_role;
grant execute on function app.current_followed_communities(uuid) to app_runtime;
