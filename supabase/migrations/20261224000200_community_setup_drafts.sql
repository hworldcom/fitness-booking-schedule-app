create table app.community_setup_drafts (
  run_id uuid not null,
  owner_profile_id uuid not null,
  id uuid not null,
  kind text not null check (kind in ('coach', 'gym')),
  name text not null check (
    char_length(name) between 2 and 80
    and name = btrim(name)
    and name !~ '[[:cntrl:]]'
  ),
  created_at timestamptz not null default statement_timestamp(),
  primary key (run_id, owner_profile_id, id),
  foreign key (run_id, owner_profile_id)
    references app.demo_run_participants(run_id, profile_id) on delete restrict
);

alter table app.community_setup_drafts owner to app_owner;
alter table app.community_setup_drafts enable row level security;
alter table app.community_setup_drafts force row level security;
revoke all on app.community_setup_drafts from public, anon, authenticated, service_role, app_runtime;
create policy internal on app.community_setup_drafts to app_owner using (true) with check (true);

create function app.current_community_setups(requested_setup uuid, after_setup uuid)
returns table (id uuid, kind text, name text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community setup unavailable' using errcode = '42501';
  end if;

  return query
    select draft.id, draft.kind, draft.name
    from app.community_setup_drafts draft
    where draft.run_id = current_setting('app.current_run_id')::uuid
      and draft.owner_profile_id = current_setting('app.current_profile_id')::uuid
      and (requested_setup is null or draft.id = requested_setup)
      and (after_setup is null or draft.id > after_setup)
    order by draft.id
    limit 21;
end
$$;

create function app.create_community_setup(requested_id uuid, requested_kind text, requested_name text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  actor_run uuid;
  actor_profile uuid;
  result_id uuid;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'community setup unavailable' using errcode = '42501';
  end if;

  actor_run := current_setting('app.current_run_id')::uuid;
  actor_profile := current_setting('app.current_profile_id')::uuid;
  insert into app.community_setup_drafts (run_id, owner_profile_id, id, kind, name)
  values (actor_run, actor_profile, requested_id, requested_kind, requested_name)
  on conflict (run_id, owner_profile_id, id) do nothing;

  -- The form supplies one ID per new setup. Retries recover its exact save.
  select draft.id into result_id
  from app.community_setup_drafts draft
  where draft.run_id = actor_run
    and draft.owner_profile_id = actor_profile
    and draft.id = requested_id
    and draft.kind = requested_kind
    and draft.name = requested_name;
  return result_id;
end
$$;

alter function app.current_community_setups(uuid, uuid) owner to app_owner;
alter function app.create_community_setup(uuid, text, text) owner to app_owner;
revoke all on function app.current_community_setups(uuid, uuid), app.create_community_setup(uuid, text, text)
  from public, anon, authenticated, service_role, app_runtime;
grant execute on function app.current_community_setups(uuid, uuid), app.create_community_setup(uuid, text, text)
  to app_runtime;
