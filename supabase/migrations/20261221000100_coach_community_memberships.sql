-- MOV-440. Joining a coach community is independent of bookings and connections.
create table app.coach_community_memberships (
  run_id uuid not null,
  coach_profile_id uuid not null,
  member_profile_id uuid not null,
  active boolean not null,
  revision integer not null check (revision between 1 and 2147483646),
  last_expected_revision integer not null check (last_expected_revision = revision - 1),
  last_operation uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (run_id, coach_profile_id, member_profile_id),
  foreign key (run_id, coach_profile_id) references app.coach_profiles(run_id, profile_id) on delete cascade,
  foreign key (run_id, member_profile_id) references app.demo_run_participants(run_id, profile_id) on delete cascade,
  check (coach_profile_id <> member_profile_id)
);

alter table app.coach_community_memberships owner to app_owner;
alter table app.coach_community_memberships enable row level security;
alter table app.coach_community_memberships force row level security;
revoke all on app.coach_community_memberships from public, anon, authenticated, service_role, app_runtime;
create policy coach_community_owner on app.coach_community_memberships to app_owner using (true) with check (true);

create function app.current_coach_community_membership(
  requested_slug text, intent text, expected_revision integer, operation_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dataset uuid;
  viewer uuid;
  host uuid;
  membership app.coach_community_memberships;
  desired boolean;
  previous_social text := coalesce(current_setting('app.coach_social_management', true), '');
begin
  if requested_slug is null or requested_slug !~ '^[a-z0-9][a-z0-9-]{0,95}$'
    or intent is null or intent not in ('status', 'join', 'leave')
    or (intent = 'status' and (expected_revision is not null or operation_id is not null))
    or (intent <> 'status' and (operation_id is null or expected_revision is null or expected_revision < 0))
    or not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community access unavailable' using errcode = '42501';
  end if;

  dataset := current_setting('app.current_run_id')::uuid;
  viewer := current_setting('app.current_profile_id')::uuid;
  perform set_config('app.coach_social_management', 'on', true);
  select c.profile_id into host from app.coach_profiles c
    where c.run_id = dataset and c.public_slug = requested_slug;
  perform set_config('app.coach_social_management', previous_social, true);
  if host is null or (intent <> 'leave' and not app.coach_website_is_public(dataset, host)) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  if host = viewer then return jsonb_build_object('status', 'owner'); end if;

  if intent <> 'status' then
    perform pg_advisory_xact_lock(hashtextextended(dataset::text || ':coach-community:' || host::text || ':' || viewer::text, 0));
    if not app.authorized_actor_context_valid(viewer, dataset, null)
      or (intent = 'join' and not app.coach_website_is_public(dataset, host)) then
      return jsonb_build_object('status', 'unavailable');
    end if;
  end if;
  select m.* into membership from app.coach_community_memberships m
    where m.run_id = dataset and m.coach_profile_id = host and m.member_profile_id = viewer;

  if intent <> 'status' then
    desired := intent = 'join';
    if membership.last_operation is distinct from operation_id then
      if coalesce(membership.revision, 0) <> expected_revision then
        return jsonb_build_object('status', 'conflict');
      end if;
      if desired is distinct from coalesce(membership.active, false) then
        insert into app.coach_community_memberships as m
          (run_id, coach_profile_id, member_profile_id, active, revision, last_expected_revision, last_operation)
        values (dataset, host, viewer, desired, 1, 0, operation_id)
        on conflict (run_id, coach_profile_id, member_profile_id) do update
          set active = excluded.active, revision = m.revision + 1,
              last_expected_revision = m.revision, last_operation = excluded.last_operation, updated_at = clock_timestamp()
        returning * into membership;
      end if;
    elsif membership.active is distinct from desired or membership.last_expected_revision <> expected_revision then
      return jsonb_build_object('status', 'conflict');
    end if;
  end if;

  return jsonb_build_object('status', 'ready', 'revision', coalesce(membership.revision, 0), 'member', coalesce(membership.active, false));
end;
$$;

alter function app.current_coach_community_membership(text, text, integer, uuid) owner to app_owner;
revoke all on function app.current_coach_community_membership(text, text, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function app.current_coach_community_membership(text, text, integer, uuid) to app_runtime;
