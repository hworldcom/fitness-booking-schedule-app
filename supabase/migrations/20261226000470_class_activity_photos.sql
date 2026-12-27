-- Extend the existing activity photo slots and visibility gates to classes.
-- Public series occurrences inherit the saved series photo slots.

create or replace function app.coach_event_accepts_photos(requested_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from app.coach_group_sessions g where g.id = requested_id)
$$;

create or replace function app.gym_event_photos_are_public(requested_gym uuid, requested_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from app.gym_group_classes c join app.gym_community_applications g on g.id = c.gym_id
    where c.id = requested_id and c.gym_id = requested_gym
      and c.cancelled_at is null and c.published and c.starts_at > statement_timestamp()
      and g.status = 'approved' and g.published and app.staff_account_active(g.profile_id, g.run_id)
  )
$$;

create or replace function app.owned_event_photos_access(requested_gym uuid, requested_id uuid, lock_event boolean)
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
    where id = requested_id and gym_id = requested_gym for update;
  else
    select * into gym_event from app.gym_group_classes
    where id = requested_id and gym_id = requested_gym;
  end if;
  if not found then raise exception 'event photo access denied' using errcode = '42501'; end if;
  return gym_event.cancelled_at is null and gym_event.starts_at > clock_timestamp();
end;
$$;

create or replace function app.event_photo_snapshot(
  requested_gym uuid, requested_id uuid, owner_view boolean, community_view boolean default false
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  editable boolean := false;
  source_id uuid := requested_id;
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
  if requested_gym is null and not owner_view then
    source_id := coalesce((
      select o.series_id from app.coach_group_series_occurrences o where o.occurrence_id = requested_id
    ), requested_id);
  end if;
  return jsonb_build_object('editable', editable, 'photos', coalesce((
    select jsonb_agg(jsonb_build_object('slot', p.slot, 'revision', p.revision, 'path', p.path) order by p.slot)
    from (
      select distinct on (available.slot) available.slot, available.revision, available.path
      from (
        select p.slot, p.revision, p.path,
          case when p.coach_event_id = requested_id or p.gym_event_id = requested_id then 0 else 1 end as priority
        from app.event_photos p
        where (case when requested_gym is null then p.coach_event_id else p.gym_event_id end)
          in (requested_id, source_id)
        union all
        select 0, b.revision, b.hero_path, case when b.session_id = requested_id then 0 else 1 end
        from app.group_session_banners b
        where community_view and not owner_view and b.session_id in (requested_id, source_id)
          and b.hero_path is not null
      ) available
      order by available.slot, available.priority
    ) p where owner_view or p.path is not null
  ), '[]'::jsonb));
end;
$$;
