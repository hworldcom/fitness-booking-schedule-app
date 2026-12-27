alter table app.gym_team_members
  add column assigned_class_access boolean not null default false,
  add constraint gym_team_members_assigned_class_access_check
    check (not assigned_class_access or linked_profile_id is not null);

create index gym_team_members_assigned_class_access_lookup
  on app.gym_team_members (run_id, linked_profile_id, gym_id)
  where assigned_class_access;

create function app.clear_changed_gym_instructor_access()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.linked_profile_id is distinct from old.linked_profile_id
    or new.invite_id is distinct from old.invite_id then
    new.assigned_class_access := false;
  end if;
  return new;
end
$$;

alter function app.clear_changed_gym_instructor_access() owner to app_owner;
revoke all on function app.clear_changed_gym_instructor_access()
  from public, anon, authenticated, service_role, app_runtime;

create trigger clear_changed_gym_instructor_access
  before update of linked_profile_id, invite_id on app.gym_team_members
  for each row execute function app.clear_changed_gym_instructor_access();

create function app.set_gym_instructor_class_access(
  requested_gym uuid,
  request_id uuid,
  requested_member uuid,
  expected_revision integer,
  enabled boolean
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  dataset uuid;
  payload_digest bytea;
  prior_digest bytea;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'gym workspace unavailable' using errcode = '42501';
  end if;
  if request_id is null or requested_member is null
    or expected_revision is null or expected_revision < 1 or enabled is null then
    raise exception 'invalid gym access command' using errcode = '22023';
  end if;

  -- The existing team, invitation, and class commands take the gym lock first.
  select g.run_id into dataset
  from app.gym_community_applications g
  where g.id = requested_gym
    and g.run_id = current_setting('app.current_run_id')::uuid
    and g.profile_id = current_setting('app.current_profile_id')::uuid
    and g.status = 'approved'
    and app.staff_account_active(g.profile_id, g.run_id)
  for update;
  if not found then
    raise exception 'gym workspace unavailable' using errcode = '42501';
  end if;

  payload_digest := sha256(convert_to(jsonb_build_object(
    'action', 'assigned-class-access',
    'id', requested_member,
    'revision', expected_revision,
    'enabled', enabled
  )::text, 'UTF8'));
  select c.payload_digest into prior_digest
  from app.gym_workspace_commands c
  where c.gym_id = requested_gym and c.command_id = request_id;
  if found then
    if prior_digest <> payload_digest then
      raise exception 'gym command changed' using errcode = '40001';
    end if;
    return;
  end if;

  update app.gym_team_members m
  set assigned_class_access = enabled,
    revision = m.revision + (m.assigned_class_access is distinct from enabled)::integer
  where m.gym_id = requested_gym
    and m.run_id = dataset
    and m.id = requested_member
    and m.revision = expected_revision
    and m.linked_profile_id is not null
    and (not enabled or app.staff_account_active(m.linked_profile_id, dataset));
  if not found then
    raise exception 'gym team entry changed or unavailable' using errcode = '40001';
  end if;

  insert into app.gym_workspace_commands (gym_id, command_id, payload_digest)
  values (requested_gym, request_id, payload_digest);
end
$$;

alter function app.set_gym_instructor_class_access(uuid, uuid, uuid, integer, boolean) owner to app_owner;
revoke all on function app.set_gym_instructor_class_access(uuid, uuid, uuid, integer, boolean)
  from public, anon, authenticated, service_role, app_runtime;
grant execute on function app.set_gym_instructor_class_access(uuid, uuid, uuid, integer, boolean) to app_runtime;

-- Only used inside the checked projections below. The roster entry ID never
-- leaves this boundary.
create function app.current_gym_workspace_grants()
returns table (gym_id uuid, gym_name text, workspace_role text, instructor_id uuid)
language sql stable
set search_path = ''
as $$
  select g.id, g.name,
    case when g.profile_id = actor.profile_id then 'owner' else 'instructor' end,
    m.id
  from (
    select current_setting('app.current_profile_id')::uuid as profile_id,
      current_setting('app.current_run_id')::uuid as run_id
  ) actor
  join app.gym_community_applications g on g.run_id = actor.run_id
  left join app.gym_team_members m on m.gym_id = g.id
    and m.run_id = actor.run_id and m.linked_profile_id = actor.profile_id
    and m.assigned_class_access
  where g.status = 'approved'
    and app.staff_account_active(g.profile_id, g.run_id)
    and (g.profile_id = actor.profile_id
      or (m.id is not null and app.staff_account_active(actor.profile_id, actor.run_id)))
$$;

alter function app.current_gym_workspace_grants() owner to app_owner;
revoke all on function app.current_gym_workspace_grants()
  from public, anon, authenticated, service_role, app_runtime;

create function app.current_gym_workspace_entries(after_gym uuid)
returns table (gym_id uuid, gym_name text, workspace_role text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'gym workspace unavailable' using errcode = '42501';
  end if;

  return query
    select g.gym_id, g.gym_name, g.workspace_role
    from app.current_gym_workspace_grants() g
    where after_gym is null or g.gym_id > after_gym
    order by g.gym_id
    limit 51;
end
$$;

alter function app.current_gym_workspace_entries(uuid) owner to app_owner;
revoke all on function app.current_gym_workspace_entries(uuid)
  from public, anon, authenticated, service_role, app_runtime;
grant execute on function app.current_gym_workspace_entries(uuid) to app_runtime;

create function app.current_assigned_gym_classes(requested_gym uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  instructor record;
  assigned_classes jsonb;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'gym workspace unavailable' using errcode = '42501';
  end if;

  select g.gym_id, g.gym_name, g.instructor_id into instructor
  from app.current_gym_workspace_grants() g
  where g.gym_id = requested_gym and g.workspace_role = 'instructor';
  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id, 'name', c.name, 'startsAt', c.starts_at,
      'durationMinutes', c.duration_minutes,
      'status', case when c.cancelled_at is not null then 'cancelled'
        when c.published then 'published' else 'unpublished' end
    ) order by c.starts_at, c.id
  ), '[]'::jsonb) into assigned_classes
  from (
    select item.id, item.name, item.starts_at, item.duration_minutes,
      item.cancelled_at, item.published
    from app.gym_group_classes item
    where item.gym_id = instructor.gym_id and item.instructor_id = instructor.instructor_id
      and item.kind = 'class' and item.starts_at > statement_timestamp()
    order by item.starts_at, item.id
    limit 50
  ) c;

  return jsonb_build_object(
    'workspace', jsonb_build_object(
      'kind', 'gym', 'id', instructor.gym_id, 'name', instructor.gym_name,
      'role', 'instructor'
    ),
    'classes', assigned_classes
  );
end
$$;

alter function app.current_assigned_gym_classes(uuid) owner to app_owner;
revoke all on function app.current_assigned_gym_classes(uuid)
  from public, anon, authenticated, service_role, app_runtime;
grant execute on function app.current_assigned_gym_classes(uuid) to app_runtime;
