-- MOV-492: independently revisioned photos for coach and gym appointments.
alter table app.event_photos
  add column coach_appointment_id uuid references app.coach_session_types(id) on delete cascade,
  add column gym_appointment_id uuid references app.gym_appointments(id) on delete cascade,
  add column managed_appointment_id uuid references app.gym_managed_appointments(id) on delete cascade,
  drop constraint event_photos_check,
  drop constraint event_photos_check1,
  add constraint event_photos_one_activity check (
    num_nonnulls(coach_event_id, gym_event_id, coach_appointment_id, gym_appointment_id, managed_appointment_id) = 1
  ),
  add constraint event_photos_activity_slot check (slot between 0 and 3 and (slot <> 0 or coach_event_id is null)),
  add unique (coach_appointment_id, slot),
  add unique (gym_appointment_id, slot),
  add unique (managed_appointment_id, slot);

create function app.appointment_photo_matches(
  p app.event_photos, requested_gym uuid, requested_id uuid, linked boolean
) returns boolean language sql immutable set search_path = '' as $$
  select requested_id = case when requested_gym is null then p.coach_appointment_id
    when linked then p.gym_appointment_id else p.managed_appointment_id end
$$;

create function app.appointment_photos_are_public(requested_gym uuid, requested_id uuid, linked boolean)
returns boolean language sql stable set search_path = '' as $$
  select case when requested_gym is null and not linked then exists (
    select 1 from app.coach_session_types t
    where t.id = requested_id and t.format = 'private' and t.bookable and not t.archived
      and app.coach_website_is_public(t.run_id, t.coach_profile_id)
      and (t.default_location_id is null or exists (
        select 1 from app.coach_training_locations l
        where l.id = t.default_location_id and l.run_id = t.run_id and l.profile_id = t.coach_profile_id
          and l.status = 'active'
      ))
  ) when linked and requested_gym is not null then exists (
    select 1 from app.gym_appointments a
    join app.gym_community_applications g on g.id = a.gym_id
    where a.id = requested_id and a.gym_id = requested_gym and a.published
      and g.status = 'approved' and g.published and app.staff_account_active(g.profile_id, g.run_id)
      and exists (
        select 1 from app.gym_appointment_offers o
        join app.gym_workspace_eligible_offers(g.id) e on e.member_id = o.member_id and e.type_id = o.type_id
        where o.gym_id = g.id and o.appointment_id = a.id
      )
  ) else false end
$$;

create function app.owned_appointment_photos_access(
  requested_gym uuid, requested_id uuid, linked boolean, lock_appointment boolean
) returns boolean language plpgsql set search_path = '' as $$
declare
  actor uuid;
  dataset uuid;
  coach_type app.coach_session_types;
  gym app.gym_community_applications;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'appointment photo access denied' using errcode = '42501';
  end if;
  actor := current_setting('app.current_profile_id')::uuid;
  dataset := current_setting('app.current_run_id')::uuid;

  if requested_gym is null then
    if linked or not app.group_coach_enabled(dataset, actor, false) then
      raise exception 'appointment photo access denied' using errcode = '42501';
    end if;
    if lock_appointment then
      select * into coach_type from app.coach_session_types t
      where t.id = requested_id and t.run_id = dataset and t.coach_profile_id = actor and t.format = 'private' for update;
    else
      select * into coach_type from app.coach_session_types t
      where t.id = requested_id and t.run_id = dataset and t.coach_profile_id = actor and t.format = 'private';
    end if;
    if not found then raise exception 'appointment photo access denied' using errcode = '42501'; end if;
    return not coach_type.archived;
  end if;

  if lock_appointment then
    select * into gym from app.gym_community_applications g where g.id = requested_gym
        and g.run_id = dataset and g.profile_id = actor and g.status = 'approved'
        and app.staff_account_active(actor, dataset) for update;
  else
    select * into gym from app.gym_community_applications g where g.id = requested_gym
        and g.run_id = dataset and g.profile_id = actor and g.status = 'approved'
        and app.staff_account_active(actor, dataset);
  end if;
  if not found then raise exception 'appointment photo access denied' using errcode = '42501'; end if;
  if linked then
    perform 1 from app.gym_appointments a where a.id = requested_id and a.gym_id = gym.id;
  else
    perform 1 from app.gym_managed_appointments a
      where a.id = requested_id and a.gym_id = gym.id and a.run_id = dataset;
  end if;
  if not found then raise exception 'appointment photo access denied' using errcode = '42501'; end if;
  return true;
end;
$$;

create function app.appointment_photo_snapshot(
  requested_gym uuid, requested_id uuid, linked boolean, owner_view boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare editable boolean := false;
begin
  if owner_view then
    editable := app.owned_appointment_photos_access(requested_gym, requested_id, linked, false);
  elsif not app.appointment_photos_are_public(requested_gym, requested_id, linked) then
    return null;
  end if;
  return jsonb_build_object('editable', editable, 'photos', coalesce((
    select jsonb_agg(jsonb_build_object('slot', p.slot, 'revision', p.revision, 'path', p.path) order by p.slot)
    from app.event_photos p
    where app.appointment_photo_matches(p, requested_gym, requested_id, linked)
      and (owner_view or p.path is not null)
  ), '[]'::jsonb));
end;
$$;

create function app.set_owned_appointment_photo(
  requested_gym uuid, requested_id uuid, linked boolean, requested_slot smallint,
  expected_revision integer, requested_path text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  previous app.event_photos;
begin
  if not app.owned_appointment_photos_access(requested_gym, requested_id, linked, true) then
    raise exception 'appointment photo changed' using errcode = '40001';
  end if;
  if requested_slot is null or requested_slot not between 0 and 3 or expected_revision is null
    or expected_revision not between 0 and 2147483646 then
    raise exception 'invalid appointment photo' using errcode = '22023';
  end if;
  actor := current_setting('app.current_profile_id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('event-photos:' || actor::text, 0));
  select * into previous from app.event_photos p
    where p.slot = requested_slot
      and app.appointment_photo_matches(p, requested_gym, requested_id, linked);
  if coalesce(previous.revision, 0) <> expected_revision then
    raise exception 'appointment photo changed' using errcode = '40001';
  end if;
  if requested_path is not null and (
    split_part(requested_path, '/', 1) <> actor::text or
    requested_path !~ '^[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' or
    requested_path = previous.path or not exists (
      select 1 from storage.objects o where o.bucket_id = 'event-photos' and o.name = requested_path
        and o.metadata->>'mimetype' = 'image/webp' and (o.metadata->>'size')::bigint between 1 and 1048576
    )
  ) then raise exception 'invalid appointment photo' using errcode = '22023'; end if;
  if previous.revision is null then
    insert into app.event_photos(coach_appointment_id, gym_appointment_id, managed_appointment_id, slot, revision, path)
    values (case when requested_gym is null then requested_id end,
            case when requested_gym is not null and linked then requested_id end,
            case when requested_gym is not null and not linked then requested_id end,
            requested_slot, 1, requested_path);
  else
    update app.event_photos p set revision = p.revision + 1, path = requested_path
    where p.slot = requested_slot and app.appointment_photo_matches(p, requested_gym, requested_id, linked);
  end if;
  return previous.path;
end;
$$;

create or replace function app.can_read_public_event_photo(requested_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from app.event_photos p
    left join app.gym_group_classes c on c.id = p.gym_event_id
    left join app.gym_appointments a on a.id = p.gym_appointment_id
    where p.path = requested_path and case
      when p.coach_event_id is not null then
        app.coach_event_accepts_photos(p.coach_event_id) and app.group_banner_is_public(p.coach_event_id)
      when p.gym_event_id is not null then app.gym_event_photos_are_public(c.gym_id, c.id)
      when p.coach_appointment_id is not null then app.appointment_photos_are_public(null, p.coach_appointment_id, false)
      when p.gym_appointment_id is not null then app.appointment_photos_are_public(a.gym_id, a.id, true)
      else false
    end
  )
$$;

alter function app.appointment_photo_matches(app.event_photos, uuid, uuid, boolean) owner to postgres;
alter function app.appointment_photos_are_public(uuid, uuid, boolean) owner to postgres;
alter function app.owned_appointment_photos_access(uuid, uuid, boolean, boolean) owner to postgres;
alter function app.appointment_photo_snapshot(uuid, uuid, boolean, boolean) owner to postgres;
alter function app.set_owned_appointment_photo(uuid, uuid, boolean, smallint, integer, text) owner to postgres;

revoke all on function app.appointment_photo_matches(app.event_photos, uuid, uuid, boolean),
  app.appointment_photos_are_public(uuid, uuid, boolean),
  app.owned_appointment_photos_access(uuid, uuid, boolean, boolean),
  app.appointment_photo_snapshot(uuid, uuid, boolean, boolean),
  app.set_owned_appointment_photo(uuid, uuid, boolean, smallint, integer, text) from public;

grant execute on function app.appointment_photo_snapshot(uuid, uuid, boolean, boolean),
  app.set_owned_appointment_photo(uuid, uuid, boolean, smallint, integer, text) to app_runtime;
