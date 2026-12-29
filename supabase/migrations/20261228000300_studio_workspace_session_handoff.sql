-- Each workspace uses its own browser credential and the same ordinary parent.
alter table app.workspace_session_handoffs
  drop constraint workspace_session_handoffs_workspace_check,
  add constraint workspace_session_handoffs_workspace_check
    check (workspace in ('personal', 'studio'));

-- Preserve the existing Personal contract while permitting the exact Studio scope.
create or replace function app.issue_workspace_session_handoff(
  requested_user uuid, requested_session uuid, requested_workspace text,
  requested_handoff_digest text, requested_browser_digest text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if (requested_workspace in ('personal', 'studio')) is not true
    or (requested_handoff_digest ~ '^[0-9a-f]{64}$') is not true
    or (requested_browser_digest ~ '^[0-9a-f]{64}$') is not true
    or requested_handoff_digest = requested_browser_digest
  then
    return false;
  end if;

  -- Serialize issuance with deletion of the parent grant.
  perform 1 from app.application_auth_sessions s
    where s.session_id = requested_session and s.auth_user_id = requested_user
    for key share;
  if not found or not app.workspace_source_session_active(requested_user, requested_session) then
    return false;
  end if;

  delete from app.workspace_session_handoffs h
    where h.source_session_id = requested_session and h.workspace_session_digest is null
      and h.handoff_expires_at <= statement_timestamp();
  insert into app.workspace_session_handoffs
    (handoff_digest, browser_digest, source_session_id, workspace)
    values (requested_handoff_digest, requested_browser_digest, requested_session, requested_workspace)
    on conflict (handoff_digest) do nothing;
  return found;
end;
$$;

-- Retry can recover the same grant, but cannot create or replace a second grant.
create or replace function app.redeem_workspace_session_handoff(
  requested_workspace text, requested_handoff_digest text,
  requested_browser_digest text, requested_workspace_session_digest text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  handoff app.workspace_session_handoffs;
begin
  if (requested_workspace in ('personal', 'studio')) is not true
    or (requested_workspace_session_digest ~ '^[0-9a-f]{64}$') is not true
    or requested_workspace_session_digest in (requested_handoff_digest, requested_browser_digest)
  then
    return false;
  end if;

  select h.* into handoff
    from app.workspace_session_handoffs h
    join app.application_auth_sessions s on s.session_id = h.source_session_id
    where h.handoff_digest = requested_handoff_digest
      and h.workspace = requested_workspace and h.browser_digest = requested_browser_digest
      and h.handoff_expires_at > statement_timestamp()
      and app.workspace_source_session_active(s.auth_user_id, s.session_id)
    for update of h;
  if not found then
    return false;
  end if;
  if handoff.workspace_session_digest is not null then
    return handoff.workspace_session_digest = requested_workspace_session_digest;
  end if;

  update app.workspace_session_handoffs
    set workspace_session_digest = requested_workspace_session_digest
    where handoff_digest = handoff.handoff_digest;
  return true;
exception
  when unique_violation then
    return false;
end;
$$;

-- Project only the verified identity needed by the existing application actor guard.
create function app.read_studio_workspace_session(requested_digest text)
returns table (auth_user_id uuid, source_session_id uuid, email text, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.auth_user_id, s.session_id, pg_catalog.lower(pg_catalog.btrim(u.email)), s.expires_at
  from app.workspace_session_handoffs h
  join app.application_auth_sessions s on s.session_id = h.source_session_id
  join auth.users u on u.id = s.auth_user_id
  where h.workspace = 'studio'
    and h.workspace_session_digest = requested_digest
    and app.workspace_source_session_active(s.auth_user_id, s.session_id);
$$;

alter function app.read_studio_workspace_session(text) owner to postgres;
revoke all on function app.read_studio_workspace_session(text) from public, anon, authenticated, service_role;
grant execute on function app.read_studio_workspace_session(text) to app_owner, app_runtime;

-- A Studio credential authorizes revoking only its original device grant.
create function app.revoke_studio_workspace_session(requested_digest text)
returns void language sql security definer set search_path = ''
as $$
  select app.revoke_application_auth_sessions(s.auth_user_id, s.source_session_id)
  from app.read_studio_workspace_session(requested_digest) s;
$$;

alter function app.revoke_studio_workspace_session(text) owner to app_owner;
revoke all on function app.revoke_studio_workspace_session(text) from public, anon, authenticated, service_role;
grant execute on function app.revoke_studio_workspace_session(text) to app_runtime;
