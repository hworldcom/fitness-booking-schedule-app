-- Project only the verified identity needed by the existing application actor guard.
create function app.read_personal_workspace_session(requested_digest text)
returns table (auth_user_id uuid, source_session_id uuid, email text, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.auth_user_id, s.session_id, pg_catalog.lower(pg_catalog.btrim(u.email)), s.expires_at
  from app.workspace_session_handoffs h
  join app.application_auth_sessions s on s.session_id = h.source_session_id
  join auth.users u on u.id = s.auth_user_id
  where h.workspace = 'personal'
    and h.workspace_session_digest = requested_digest
    and app.workspace_source_session_active(s.auth_user_id, s.session_id);
$$;

alter function app.read_personal_workspace_session(text) owner to postgres;
revoke all on function app.read_personal_workspace_session(text) from public, anon, authenticated;
grant execute on function app.read_personal_workspace_session(text) to app_owner, app_runtime;

-- A Personal credential authorizes revoking only its original device grant.
create function app.revoke_personal_workspace_session(requested_digest text)
returns void language sql security definer set search_path = ''
as $$
  select app.revoke_application_auth_sessions(s.auth_user_id, s.source_session_id)
  from app.read_personal_workspace_session(requested_digest) s;
$$;

alter function app.revoke_personal_workspace_session(text) owner to app_owner;
revoke all on function app.revoke_personal_workspace_session(text) from public, anon, authenticated;
grant execute on function app.revoke_personal_workspace_session(text) to app_runtime;
