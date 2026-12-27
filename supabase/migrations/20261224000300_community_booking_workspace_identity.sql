create table app.community_booking_workspaces (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  owner_profile_id uuid not null,
  setup_id uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  unique (run_id, owner_profile_id, setup_id),
  foreign key (run_id, owner_profile_id, setup_id)
    references app.community_setup_drafts(run_id, owner_profile_id, id) on delete restrict
);

alter table app.community_booking_workspaces owner to app_owner;
alter table app.community_booking_workspaces enable row level security;
alter table app.community_booking_workspaces force row level security;
revoke all on app.community_booking_workspaces
  from public, anon, authenticated, service_role, app_runtime;
create policy internal on app.community_booking_workspaces
  to app_owner using (true) with check (true);

create function app.prepare_community_booking_workspace(requested_setup uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  actor_run uuid;
  actor_profile uuid;
  workspace_id uuid;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community booking workspace unavailable' using errcode = '42501';
  end if;

  actor_run := current_setting('app.current_run_id')::uuid;
  actor_profile := current_setting('app.current_profile_id')::uuid;
  insert into app.community_booking_workspaces (run_id, owner_profile_id, setup_id)
  select draft.run_id, draft.owner_profile_id, draft.id
  from app.community_setup_drafts draft
  where draft.id = requested_setup
    and draft.run_id = actor_run
    and draft.owner_profile_id = actor_profile
  on conflict (run_id, owner_profile_id, setup_id) do nothing
  returning id into workspace_id;

  if workspace_id is not null then
    return workspace_id;
  end if;

  select workspace.id into workspace_id
  from app.community_booking_workspaces workspace
  where workspace.setup_id = requested_setup
    and workspace.run_id = actor_run
    and workspace.owner_profile_id = actor_profile;
  return workspace_id;
end
$$;

create function app.current_owned_community_booking_workspace(requested_workspace uuid)
returns table (workspace_id uuid, setup_id uuid, name text, kind text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community booking workspace unavailable' using errcode = '42501';
  end if;

  return query
    select workspace.id, draft.id, draft.name, draft.kind
    from app.community_booking_workspaces workspace
    join app.community_setup_drafts draft
      on (draft.run_id, draft.owner_profile_id, draft.id)
        = (workspace.run_id, workspace.owner_profile_id, workspace.setup_id)
    where workspace.id = requested_workspace
      and workspace.run_id = current_setting('app.current_run_id')::uuid
      and workspace.owner_profile_id = current_setting('app.current_profile_id')::uuid;
end
$$;

create function app.create_community_setup_with_workspace(
  requested_id uuid,
  requested_kind text,
  requested_name text
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  setup_id uuid;
begin
  setup_id := app.create_community_setup(requested_id, requested_kind, requested_name);
  if setup_id is null then
    return null;
  end if;

  if app.prepare_community_booking_workspace(setup_id) is null then
    raise exception 'community booking workspace could not be saved' using errcode = '40001';
  end if;
  return setup_id;
end
$$;

alter function app.prepare_community_booking_workspace(uuid) owner to app_owner;
alter function app.current_owned_community_booking_workspace(uuid) owner to app_owner;
alter function app.create_community_setup_with_workspace(uuid, text, text) owner to app_owner;
revoke all on function app.prepare_community_booking_workspace(uuid),
  app.current_owned_community_booking_workspace(uuid),
  app.create_community_setup_with_workspace(uuid, text, text)
  from public, anon, authenticated, service_role, app_runtime;
grant execute on function app.prepare_community_booking_workspace(uuid),
  app.current_owned_community_booking_workspace(uuid),
  app.create_community_setup_with_workspace(uuid, text, text)
  to app_runtime;
