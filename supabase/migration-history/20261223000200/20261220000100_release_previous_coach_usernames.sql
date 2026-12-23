-- MOV-407: a rename replaces a coach's confirmed username.
lock table app.account_personal_details in share row exclusive mode;
do $$ begin perform pg_catalog.pg_advisory_xact_lock(3381, 1); end $$;

-- Keep the current confirmation and previously deleted-account reservations.
delete from app.coach_public_handles h
where h.profile_id is not null
  and not exists (
    select 1 from app.account_personal_details d
    where d.profile_id = h.profile_id and d.username = h.username
  );

create unique index coach_public_handles_one_current_per_owner
  on app.coach_public_handles(profile_id) where profile_id is not null;

create or replace function app.guard_published_coach_username() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(3381, 1);
  if new.username is null then
    if exists(select 1 from app.coach_public_handles where profile_id = new.profile_id) then
      raise exception 'Replace your published username rather than clearing it.'
        using errcode = '23514', constraint = 'published_coach_username_required';
    end if;
    return new;
  end if;
  if exists(
    select 1 from app.coach_public_handles h
    where h.username = new.username and h.profile_id is distinct from new.profile_id
  ) then
    raise exception 'Username unavailable.'
      using errcode = '23505', constraint = 'account_username_unique';
  end if;

  -- The Account write and the confirmed-link rename both roll back if the
  -- canonical username claim fails.
  update app.coach_public_handles
  set username = new.username
  where profile_id = new.profile_id and username <> new.username;
  return new;
end $$;

create or replace function app.public_coach_handle(requested_value text, by_slug boolean default false)
returns table(public_slug text, username text)
language sql stable security definer set search_path='' as $$
  select c.public_slug, d.username
  from app.coach_profiles c
  join app.account_personal_details d on d.profile_id = c.profile_id
  join app.coach_public_handles h on h.username = d.username and h.profile_id = c.profile_id
  where app.coach_website_is_public(c.run_id, c.profile_id)
    and case when by_slug then c.public_slug = requested_value else d.username = requested_value end
$$;
