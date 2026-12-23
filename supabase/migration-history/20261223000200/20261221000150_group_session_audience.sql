-- MOV-448. Group audience is selected on the draft and fixed on publication.
alter table app.coach_group_sessions add column audience text not null default 'everyone'
  check (audience in ('everyone', 'community'));

create function app.viewer_can_access_coach_community(dataset uuid, host uuid)
returns boolean language plpgsql set search_path = '' as $$
declare viewer uuid;
begin
  if dataset is null or host is null or not app.authorized_actor_context_valid(null, dataset, null) then
    return false;
  end if;
  viewer := current_setting('app.current_profile_id')::uuid;
  return viewer = host or exists (
    select 1 from app.coach_community_memberships m
      where (m.run_id, m.coach_profile_id, m.member_profile_id) = (dataset, host, viewer) and m.active
  );
end;
$$;
alter function app.viewer_can_access_coach_community(uuid, uuid) owner to app_owner;
revoke all on function app.viewer_can_access_coach_community(uuid, uuid) from public, anon, authenticated, service_role, app_runtime;

create function app.guard_group_audience() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'draft' and new.audience is distinct from old.audience then
    raise exception 'published group audience is fixed' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
alter function app.guard_group_audience() owner to app_owner;
revoke all on function app.guard_group_audience() from public, anon, authenticated, service_role, app_runtime;
create trigger guard_group_audience before update of audience on app.coach_group_sessions
for each row execute function app.guard_group_audience();

create function app.guard_community_group_registration() returns trigger
language plpgsql set search_path = '' as $$
declare group_row app.coach_group_sessions;
begin
  select * into group_row from app.coach_group_sessions where (run_id, id) = (new.run_id, new.session_id);
  if group_row.audience = 'community' then
    -- Serialize joining the session with joining or leaving this community.
    perform pg_advisory_xact_lock(hashtextextended(new.run_id::text || ':coach-community:' ||
      group_row.coach_profile_id::text || ':' || new.athlete_profile_id::text, 0));
    if not app.authorized_actor_context_valid(new.athlete_profile_id, new.run_id, null)
      or not app.viewer_can_access_coach_community(new.run_id, group_row.coach_profile_id) then
      raise exception 'group session is unavailable' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
alter function app.guard_community_group_registration() owner to app_owner;
revoke all on function app.guard_community_group_registration() from public, anon, authenticated, service_role, app_runtime;
create trigger guard_community_group_registration before insert on app.coach_group_registrations
for each row execute function app.guard_community_group_registration();

-- Public storage reads expose Everyone covers. The author still owns the private cover.
create or replace function app.group_banner_is_public(requested_session uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from app.coach_group_sessions g join app.demo_runs r on r.id = g.run_id
    where g.id = requested_session and g.status <> 'draft' and g.audience = 'everyone'
      and r.status = 'active' and r.catalogue_visibility = 'public'
      and app.group_coach_enabled(g.run_id, g.coach_profile_id, true));
$$;
