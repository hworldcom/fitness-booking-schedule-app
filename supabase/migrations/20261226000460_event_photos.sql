-- Private photos for exact coach or gym events. Coach covers retain their existing contract.
create table app.event_photos (
  coach_event_id uuid references app.coach_group_sessions(id) on delete cascade,
  gym_event_id uuid references app.gym_group_classes(id) on delete cascade,
  slot smallint not null,
  revision integer not null check (revision > 0),
  path text unique,
  check (num_nonnulls(coach_event_id, gym_event_id) = 1),
  check (slot between 0 and 3 and (slot <> 0 or gym_event_id is not null)),
  unique (coach_event_id, slot),
  unique (gym_event_id, slot)
);
alter table app.event_photos owner to app_owner;
alter table app.event_photos enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-photos', 'event-photos', false, 1048576, array['image/webp']);

create function app.coach_event_accepts_photos(requested_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from app.coach_group_sessions g
    where g.id = requested_id and g.session_type_id is null
      and not exists (select 1 from app.coach_group_series s where s.id = g.id)
      and not exists (select 1 from app.coach_group_series_occurrences o where o.occurrence_id = g.id)
  )
$$;

create function app.gym_event_photos_are_public(requested_gym uuid, requested_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from app.gym_group_classes c join app.gym_community_applications g on g.id = c.gym_id
    where c.id = requested_id and c.gym_id = requested_gym and c.kind = 'event'
      and c.cancelled_at is null and c.published and c.starts_at > statement_timestamp()
      and g.status = 'approved' and g.published and app.staff_account_active(g.profile_id, g.run_id)
  )
$$;

create function app.owned_event_photos_access(requested_gym uuid, requested_id uuid, lock_event boolean)
returns boolean language plpgsql set search_path = '' as $$
declare
  actor uuid;
  dataset uuid;
  coach_event app.coach_group_sessions;
  gym_event app.gym_group_classes;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'event photo access denied' using errcode = '42501';
  end if;
  actor := current_setting('app.current_profile_id')::uuid;
  dataset := current_setting('app.current_run_id')::uuid;
  if requested_gym is null then
    if not app.group_coach_enabled(dataset, actor, false) or not app.coach_event_accepts_photos(requested_id) then
      raise exception 'event photo access denied' using errcode = '42501';
    end if;
    if lock_event then
      select * into coach_event from app.coach_group_sessions
      where id = requested_id and run_id = dataset and coach_profile_id = actor for update;
    else
      select * into coach_event from app.coach_group_sessions
      where id = requested_id and run_id = dataset and coach_profile_id = actor;
    end if;
    if not found then raise exception 'event photo access denied' using errcode = '42501'; end if;
    return coach_event.status = 'draft' or
      (coach_event.starts_at > clock_timestamp() and
       (coach_event.status = 'confirmed' or
        (coach_event.status = 'open' and coach_event.decision_deadline_at > clock_timestamp())));
  end if;
  if lock_event then
    perform 1 from app.gym_community_applications
    where id = requested_gym and profile_id = actor and run_id = dataset and status = 'approved'
      and app.staff_account_active(actor, dataset) for update;
  else
    perform 1 from app.gym_community_applications
    where id = requested_gym and profile_id = actor and run_id = dataset and status = 'approved'
      and app.staff_account_active(actor, dataset);
  end if;
  if not found then raise exception 'event photo access denied' using errcode = '42501'; end if;
  if lock_event then
    select * into gym_event from app.gym_group_classes
    where id = requested_id and gym_id = requested_gym and kind = 'event' for update;
  else
    select * into gym_event from app.gym_group_classes
    where id = requested_id and gym_id = requested_gym and kind = 'event';
  end if;
  if not found then raise exception 'event photo access denied' using errcode = '42501'; end if;
  return gym_event.cancelled_at is null and gym_event.starts_at > clock_timestamp();
end;
$$;

create function app.community_event_media_is_visible(requested_id uuid, viewer uuid) returns boolean
language sql stable set search_path = '' as $$
  select viewer is not null and exists (
    select 1 from app.coach_group_sessions g
    where g.id = requested_id and g.status <> 'draft' and g.audience = 'community'
      and app.coach_event_accepts_photos(g.id)
      and app.staff_account_active(viewer, g.run_id)
      and app.group_coach_enabled(g.run_id, g.coach_profile_id, true)
      and (viewer = g.coach_profile_id or exists (
        select 1 from app.coach_community_memberships m
        where (m.run_id, m.coach_profile_id, m.member_profile_id)
          = (g.run_id, g.coach_profile_id, viewer) and m.active
      ))
  )
$$;

create function app.event_photo_snapshot(
  requested_gym uuid, requested_id uuid, owner_view boolean, community_view boolean default false
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare editable boolean := false;
begin
  if owner_view then
    editable := app.owned_event_photos_access(requested_gym, requested_id, false);
  elsif community_view then
    if requested_gym is not null or not app.authorized_actor_context_valid(null, null, null)
      or not app.community_event_media_is_visible(requested_id, current_setting('app.current_profile_id', true)::uuid)
      or not exists (select 1 from app.coach_group_sessions g where g.id = requested_id
        and g.run_id = current_setting('app.current_run_id', true)::uuid)
    then return null; end if;
  elsif requested_gym is null then
    if not app.coach_event_accepts_photos(requested_id) or not app.group_banner_is_public(requested_id) then return null; end if;
  elsif not app.gym_event_photos_are_public(requested_gym, requested_id) then
    return null;
  end if;
  return jsonb_build_object('editable', editable, 'photos', coalesce((
    select jsonb_agg(jsonb_build_object('slot', p.slot, 'revision', p.revision, 'path', p.path) order by p.slot)
    from (
      select p.slot, p.revision, p.path from app.event_photos p
      where (case when requested_gym is null then p.coach_event_id else p.gym_event_id end) = requested_id
        and (owner_view or p.path is not null)
      union all
      select 0, b.revision, b.hero_path from app.group_session_banners b
      where community_view and not owner_view and b.session_id = requested_id and b.hero_path is not null
    ) p
  ), '[]'::jsonb));
end;
$$;

create function app.set_owned_event_photo(
  requested_gym uuid, requested_id uuid, requested_slot smallint, expected_revision integer, requested_path text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  previous app.event_photos;
begin
  if not app.owned_event_photos_access(requested_gym, requested_id, true) then
    raise exception 'event photo changed' using errcode = '40001';
  end if;
  if requested_slot is null or requested_slot not between 0 and 3
    or (requested_gym is null and requested_slot = 0)
    or expected_revision is null or expected_revision not between 0 and 2147483646 then
    raise exception 'invalid event photo' using errcode = '22023';
  end if;
  actor := current_setting('app.current_profile_id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('event-photos:' || actor::text, 0));
  select * into previous from app.event_photos p
    where p.slot = requested_slot
      and (case when requested_gym is null then p.coach_event_id else p.gym_event_id end) = requested_id;
  if coalesce(previous.revision, 0) <> expected_revision then
    raise exception 'event photo changed' using errcode = '40001';
  end if;
  if requested_path is not null and (
    split_part(requested_path, '/', 1) <> actor::text or
    requested_path !~ '^[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' or
    requested_path = previous.path or not exists (
      select 1 from storage.objects o where o.bucket_id = 'event-photos' and o.name = requested_path
        and o.metadata->>'mimetype' = 'image/webp' and (o.metadata->>'size')::bigint between 1 and 1048576
    )
  ) then raise exception 'invalid event photo' using errcode = '22023'; end if;
  if previous.revision is null then
    insert into app.event_photos(coach_event_id, gym_event_id, slot, revision, path)
    values (case when requested_gym is null then requested_id end,
            case when requested_gym is not null then requested_id end,
            requested_slot, 1, requested_path);
  else
    update app.event_photos p set revision = p.revision + 1, path = requested_path
    where p.slot = requested_slot
      and (case when requested_gym is null then p.coach_event_id else p.gym_event_id end) = requested_id;
  end if;
  return previous.path;
end;
$$;

create function app.current_event_photo_storage_owner() returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(app.current_storage_event_owner(), (
    select g.profile_id from app.gym_community_applications g
    where g.profile_id = app.current_storage_profile_id() and g.status = 'approved'
      and app.staff_account_active(g.profile_id, g.run_id) limit 1
  ))
$$;

create function app.can_remove_unattached_event_photo(requested_path text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare actor uuid := app.current_event_photo_storage_owner();
begin
  if actor is null or split_part(requested_path, '/', 1) <> actor::text then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('event-photos:' || actor::text, 0));
  return not exists (select 1 from app.event_photos p where p.path = requested_path);
end;
$$;

create function app.can_read_public_event_photo(requested_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from app.event_photos p
    left join app.gym_group_classes c on c.id = p.gym_event_id
    where p.path = requested_path
      and (case when p.coach_event_id is not null then
          app.coach_event_accepts_photos(p.coach_event_id) and app.group_banner_is_public(p.coach_event_id)
        else app.gym_event_photos_are_public(c.gym_id, c.id) end)
  )
$$;

create function app.can_read_community_event_media(requested_bucket text, requested_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when requested_bucket = 'event-photos' then exists (
      select 1 from app.event_photos p where p.path = requested_path
        and app.community_event_media_is_visible(p.coach_event_id, app.current_storage_profile_id())
    )
    when requested_bucket = 'event-banners' then exists (
      select 1 from app.group_session_banners b where requested_path in (b.card_path, b.hero_path)
        and app.community_event_media_is_visible(b.session_id, app.current_storage_profile_id())
    )
    else false
  end
$$;

alter function app.coach_event_accepts_photos(uuid) owner to postgres;
alter function app.gym_event_photos_are_public(uuid, uuid) owner to postgres;
alter function app.owned_event_photos_access(uuid, uuid, boolean) owner to postgres;
alter function app.community_event_media_is_visible(uuid, uuid) owner to postgres;
alter function app.event_photo_snapshot(uuid, uuid, boolean, boolean) owner to postgres;
alter function app.set_owned_event_photo(uuid, uuid, smallint, integer, text) owner to postgres;
alter function app.current_event_photo_storage_owner() owner to postgres;
alter function app.can_remove_unattached_event_photo(text) owner to postgres;
alter function app.can_read_public_event_photo(text) owner to postgres;
alter function app.can_read_community_event_media(text, text) owner to postgres;

revoke all on function app.coach_event_accepts_photos(uuid),
  app.gym_event_photos_are_public(uuid, uuid), app.owned_event_photos_access(uuid, uuid, boolean),
  app.community_event_media_is_visible(uuid, uuid),
  app.event_photo_snapshot(uuid, uuid, boolean, boolean), app.set_owned_event_photo(uuid, uuid, smallint, integer, text),
  app.current_event_photo_storage_owner(), app.can_remove_unattached_event_photo(text),
  app.can_read_public_event_photo(text), app.can_read_community_event_media(text, text) from public;

grant execute on function app.event_photo_snapshot(uuid, uuid, boolean, boolean),
  app.set_owned_event_photo(uuid, uuid, smallint, integer, text) to app_runtime;
grant execute on function app.current_event_photo_storage_owner(),
  app.can_remove_unattached_event_photo(text) to authenticated;
grant execute on function app.can_read_public_event_photo(text) to anon, authenticated;
grant execute on function app.can_read_community_event_media(text, text) to authenticated;

create policy event_photos_owner_upload on storage.objects for insert to authenticated
with check (bucket_id = 'event-photos'
  and name ~ '^[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$'
  and split_part(name, '/', 1) = ((select app.current_event_photo_storage_owner()))::text);
create policy event_photos_owner_read on storage.objects for select to authenticated
using (bucket_id = 'event-photos' and split_part(name, '/', 1) = ((select app.current_event_photo_storage_owner()))::text);
create policy event_photos_current_public_read on storage.objects for select to anon, authenticated
using (bucket_id = 'event-photos' and app.can_read_public_event_photo(name));
create policy event_photos_owner_cleanup on storage.objects for delete to authenticated
using (bucket_id = 'event-photos' and app.can_remove_unattached_event_photo(name));
create policy current_community_event_media_read on storage.objects for select to authenticated
using (bucket_id in ('event-photos', 'event-banners') and app.can_read_community_event_media(bucket_id, name));
