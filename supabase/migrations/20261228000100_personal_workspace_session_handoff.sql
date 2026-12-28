-- The canonical application session remains the authority for workspace access.
create table app.workspace_session_handoffs (
  handoff_digest text primary key check (handoff_digest ~ '^[0-9a-f]{64}$'),
  browser_digest text not null check (browser_digest ~ '^[0-9a-f]{64}$'
    and browser_digest <> handoff_digest),
  source_session_id uuid not null references app.application_auth_sessions(session_id)
    on delete cascade,
  workspace text not null check (workspace = 'personal'),
  handoff_expires_at timestamptz not null default (statement_timestamp() + interval '5 minutes'),
  workspace_session_digest text unique check (workspace_session_digest ~ '^[0-9a-f]{64}$'
    and workspace_session_digest <> handoff_digest and workspace_session_digest <> browser_digest)
);

alter table app.workspace_session_handoffs owner to app_owner;
alter table app.workspace_session_handoffs enable row level security;
alter table app.workspace_session_handoffs force row level security;
create policy workspace_session_handoff_management on app.workspace_session_handoffs
  to app_owner using (true) with check (true);
create index workspace_session_handoffs_source_idx
  on app.workspace_session_handoffs (source_session_id);
revoke all on table app.workspace_session_handoffs from public, anon, authenticated, app_runtime;

-- A workspace request does not load a Supabase browser session. Keep the
-- canonical account eligibility checks behind an owner-only predicate.
create function app.workspace_source_session_active(requested_user uuid, requested_session uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.current_application_auth_purpose(requested_user, requested_session)
      is not distinct from 'ordinary'
    and exists (
      select 1 from auth.users u
      where u.id = requested_user and u.email_confirmed_at is not null
        and nullif(btrim(u.email), '') is not null and u.deleted_at is null
        and u.is_anonymous is not true
        and (u.banned_until is null or u.banned_until <= statement_timestamp())
        and exists (select 1 from auth.identities i
          where i.user_id = u.id and i.provider in ('email', 'google'))
    );
$$;

alter function app.workspace_source_session_active(uuid, uuid) owner to postgres;
revoke all on function app.workspace_source_session_active(uuid, uuid)
  from public, anon, authenticated, app_runtime;
grant execute on function app.workspace_source_session_active(uuid, uuid) to app_owner;

-- The trusted application supplies an already verified ordinary parent session.
create function app.issue_workspace_session_handoff(
  requested_user uuid, requested_session uuid, requested_workspace text,
  requested_handoff_digest text, requested_browser_digest text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if requested_workspace is distinct from 'personal'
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
create function app.redeem_workspace_session_handoff(
  requested_workspace text, requested_handoff_digest text,
  requested_browser_digest text, requested_workspace_session_digest text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  handoff app.workspace_session_handoffs;
begin
  if requested_workspace is distinct from 'personal'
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

-- Reading a workspace grant cannot revive, extend, or replace its parent.
create function app.current_workspace_session(
  requested_workspace text, requested_workspace_session_digest text
) returns table (auth_user_id uuid, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.auth_user_id, s.expires_at
    from app.workspace_session_handoffs h
    join app.application_auth_sessions s on s.session_id = h.source_session_id
    where h.workspace = requested_workspace
      and h.workspace_session_digest = requested_workspace_session_digest
      and app.workspace_source_session_active(s.auth_user_id, s.session_id);
$$;

alter function app.issue_workspace_session_handoff(uuid, uuid, text, text, text) owner to app_owner;
alter function app.redeem_workspace_session_handoff(text, text, text, text) owner to app_owner;
alter function app.current_workspace_session(text, text) owner to app_owner;
revoke all on function app.issue_workspace_session_handoff(uuid, uuid, text, text, text),
  app.redeem_workspace_session_handoff(text, text, text, text),
  app.current_workspace_session(text, text) from public, anon, authenticated;
grant execute on function app.issue_workspace_session_handoff(uuid, uuid, text, text, text),
  app.redeem_workspace_session_handoff(text, text, text, text),
  app.current_workspace_session(text, text) to app_runtime;
