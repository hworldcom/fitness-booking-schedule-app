create table app.member_profile_links (
  slug text primary key check (slug ~ '^[a-z][a-z0-9_-]{2,47}$'),
  profile_id uuid unique references app.profiles(id) on delete set null,
  run_id uuid references app.demo_runs(id) on delete set null,
  enabled boolean not null default false,
  revision integer not null check (revision > 0)
);
alter table app.member_profile_links owner to app_owner;
alter table app.member_profile_links enable row level security;
alter table app.member_profile_links force row level security;
revoke all on app.member_profile_links from public, anon, authenticated, app_runtime;

create function app.owned_member_profile_link()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid;
begin
  if not app.authorized_actor_context_valid(null, null, null) then return null; end if;
  owner_id := current_setting('app.current_profile_id')::uuid;
  return (
    select jsonb_build_object('profileId', owner_id, 'slug', link.slug,
      'enabled', coalesce(link.enabled, false), 'revision', coalesce(link.revision, 0))
    from app.profiles p left join app.member_profile_links link on link.profile_id = p.id
    where p.id = owner_id
  );
end
$$;
alter function app.owned_member_profile_link() owner to postgres;
revoke all on function app.owned_member_profile_link() from public, anon, authenticated, app_runtime;
grant execute on function app.owned_member_profile_link() to app_runtime;

create function app.set_owned_member_profile_link(
  expected_profile uuid, expected_revision integer, requested_enabled boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
  dataset uuid;
  existing app.member_profile_links;
  candidate text;
  username text;
begin
  if not app.authorized_actor_context_valid(null, null, null) then return null; end if;
  owner_id := current_setting('app.current_profile_id')::uuid;
  dataset := current_setting('app.current_run_id')::uuid;
  if expected_profile is distinct from owner_id or requested_enabled is null
    or expected_revision is null or expected_revision < 0 then return null; end if;
  if requested_enabled and not app.staff_account_active(owner_id, dataset) then return null; end if;

  perform 1 from app.profiles where id=owner_id for update;
  select * into existing from app.member_profile_links where profile_id=owner_id;
  if coalesce(existing.enabled, false) = requested_enabled
    and (not requested_enabled or existing.run_id = dataset) then
    return app.owned_member_profile_link();
  end if;
  if coalesce(existing.revision, 0) <> expected_revision then
    return jsonb_build_object('conflict',true);
  end if;
  if existing.profile_id is not null then
    update app.member_profile_links
    set enabled=requested_enabled, revision=revision+1,
        run_id=case when requested_enabled then dataset else run_id end
    where profile_id=owner_id;
  else
    select d.username into username from app.account_personal_details d where d.profile_id=owner_id;
    candidate := coalesce(username, 'member-' || left(replace(gen_random_uuid()::text, '-', ''), 12));
    for attempt in 1..5 loop
      insert into app.member_profile_links(slug, profile_id, run_id, enabled, revision)
        values (candidate, owner_id, dataset, true, 1)
        on conflict (slug) do nothing;
      if found then exit; end if;
      candidate := coalesce(username, 'member') || '-' || left(replace(gen_random_uuid()::text, '-', ''), 12);
      if attempt = 5 then raise exception 'Could not reserve a personal profile URL'; end if;
    end loop;
  end if;
  return app.owned_member_profile_link();
end
$$;
alter function app.set_owned_member_profile_link(uuid, integer, boolean) owner to postgres;
revoke all on function app.set_owned_member_profile_link(uuid, integer, boolean) from public, anon, authenticated, app_runtime;
grant execute on function app.set_owned_member_profile_link(uuid, integer, boolean) to app_runtime;

create function app.public_member_profile_link(requested_slug text)
returns table(profile_id uuid, display_name text, avatar_storage_path text, avatar_updated_at timestamptz, revision integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, p.avatar_storage_path, p.avatar_updated_at, link.revision
  from app.member_profile_links link join app.profiles p on p.id=link.profile_id
  where link.slug=requested_slug and link.enabled and app.staff_account_active(p.id,link.run_id)
$$;
alter function app.public_member_profile_link(text) owner to postgres;
revoke all on function app.public_member_profile_link(text) from public, anon, authenticated, app_runtime;
grant execute on function app.public_member_profile_link(text) to app_runtime;

create function app.can_read_public_member_avatar(requested_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from app.profiles p join app.member_profile_links link on link.profile_id=p.id
    where p.id=case
      when split_part(requested_path, '/', 1) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then split_part(requested_path, '/', 1)::uuid
    end
      and p.avatar_storage_path=requested_path and p.avatar_updated_at is not null
      and link.enabled and app.staff_account_active(p.id,link.run_id)
  )
$$;
alter function app.can_read_public_member_avatar(text) owner to postgres;
revoke all on function app.can_read_public_member_avatar(text) from public, anon, authenticated, app_runtime;
grant execute on function app.can_read_public_member_avatar(text) to anon, authenticated;

create policy account_avatars_public_member_link_select on storage.objects
for select to anon, authenticated using (
  bucket_id = 'account-avatars'
  and storage.allow_only_operation('object.get_authenticated')
  and app.can_read_public_member_avatar(name)
);
