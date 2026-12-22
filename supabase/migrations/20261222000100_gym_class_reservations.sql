-- MOV-471. A gym owns the class and its capacity. Members reserve their own seats.
alter table app.gym_group_classes
  add column capacity smallint not null default 12 check (capacity between 1 and 100),
  add column cancelled_at timestamptz,
  add constraint cancelled_gym_class_is_hidden check (cancelled_at is null or not published),
  add unique (gym_id, id);

create table app.gym_class_reservations (
  id uuid primary key,
  gym_id uuid not null,
  class_id uuid not null,
  run_id uuid not null,
  profile_id uuid not null,
  terms jsonb not null,
  status text not null default 'reserved' check (status in ('reserved', 'cancelled', 'gym-cancelled')),
  created_at timestamptz not null default clock_timestamp(),
  cancelled_at timestamptz,
  foreign key (gym_id, class_id) references app.gym_group_classes(gym_id, id) on delete restrict,
  foreign key (gym_id, run_id) references app.gym_community_applications(id, run_id) on delete restrict,
  foreign key (run_id, profile_id) references app.demo_run_participants(run_id, profile_id) on delete restrict,
  check ((status = 'reserved') = (cancelled_at is null))
);
alter table app.gym_class_reservations owner to app_owner;
alter table app.gym_class_reservations enable row level security;
alter table app.gym_class_reservations force row level security;
revoke all on app.gym_class_reservations from public, anon, authenticated, service_role,
  app_runtime, app_notification_worker, app_media_worker;
create policy gym_class_reservations_internal on app.gym_class_reservations to app_owner
  using (true) with check (true);
create unique index gym_class_one_reserved_seat on app.gym_class_reservations(class_id, profile_id)
  where status = 'reserved';
create index gym_class_member_history on app.gym_class_reservations(run_id, profile_id, created_at desc, id desc);

create function app.guard_booked_gym_class() returns trigger
language plpgsql security definer set search_path = '' as $$
declare reserved_count integer;
begin
  if old.cancelled_at is not null then
    raise exception 'this gym class has been cancelled' using errcode = '40001';
  end if;
  select count(*) into reserved_count from app.gym_class_reservations r
    where r.class_id = old.id and r.status = 'reserved';
  if new.capacity < reserved_count or (reserved_count > 0 and
    (new.name, new.instructor_id, new.starts_at, new.duration_minutes, new.amount_cents)
    is distinct from (old.name, old.instructor_id, old.starts_at, old.duration_minutes, old.amount_cents)) then
    raise exception 'existing reservations protect this class' using errcode = '40001';
  end if;
  return new;
end $$;
alter function app.guard_booked_gym_class() owner to app_owner;
revoke all on function app.guard_booked_gym_class() from public, anon, authenticated, service_role, app_runtime;
create trigger guard_booked_gym_class before update on app.gym_group_classes
  for each row execute function app.guard_booked_gym_class();

create function app.gym_class_projection(class_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id',c.id,'name',c.name,'instructor',m.name,'startsAt',c.starts_at,
    'durationMinutes',c.duration_minutes,'amountCents',c.amount_cents,'capacity',c.capacity,'revision',c.revision,
    'spotsLeft',c.capacity - (select count(*) from app.gym_class_reservations r where r.class_id=c.id and r.status='reserved'),
    'cancelledAt',c.cancelled_at)
  from app.gym_group_classes c join app.gym_team_members m on m.gym_id=c.gym_id and m.id=c.instructor_id
  where c.id=class_id
$$;
alter function app.gym_class_projection(uuid) owner to app_owner;
revoke all on function app.gym_class_projection(uuid) from public, anon, authenticated, service_role, app_runtime;

create or replace function app.gym_workspace_classes(requested_gym uuid, owner_view boolean) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(app.gym_class_projection(row.id) ||
    case when owner_view then jsonb_build_object('instructorId',row.instructor_id,'published',row.published,'revision',row.revision)
      else '{}'::jsonb end order by row.starts_at,row.id),'[]'::jsonb)
  from (
    select c.id,c.starts_at,c.instructor_id,c.published,c.revision from app.gym_group_classes c
    where c.gym_id=requested_gym and (owner_view or c.published) and c.starts_at>statement_timestamp()
    order by c.starts_at,c.id limit 50
  ) row
$$;

-- Keep using the original editor's validation and payload receipts for older clients.
create function app.mutate_owned_gym_class(requested_gym uuid, request_id uuid, payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare gym app.gym_community_applications;
  prior bytea; digest bytea; target_class_id uuid; new_capacity integer;
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'gym workspace unavailable' using errcode='42501';
  end if;
  if request_id is null or jsonb_typeof(payload) is distinct from 'object' or length(payload::text)>8192
    or coalesce(payload->>'action','') not in ('class','cancel-class') then
    raise exception 'invalid gym class command' using errcode='22023';
  end if;
  select * into gym from app.gym_community_applications g where g.id=requested_gym and g.status='approved'
    and g.run_id=current_setting('app.current_run_id')::uuid and g.profile_id=current_setting('app.current_profile_id')::uuid
    and app.staff_account_active(g.profile_id,g.run_id) for update;
  if not found then raise exception 'gym workspace unavailable' using errcode='42501'; end if;
  target_class_id:=(payload->>'id')::uuid;
  digest:=sha256(convert_to(payload::text,'UTF8'));
  select c.payload_digest into prior from app.gym_workspace_commands c
    where c.gym_id=gym.id and c.command_id=request_id;
  if found then
    if prior<>digest then raise exception 'gym command changed' using errcode='40001'; end if;
    return;
  end if;
  if payload->>'action'='class' then
    new_capacity:=(payload->>'capacity')::integer;
    if new_capacity is null or new_capacity not between 1 and 100 then
      raise exception 'invalid gym class capacity' using errcode='22023';
    end if;
    perform app.mutate_gym_workspace(requested_gym,request_id,payload);
    update app.gym_group_classes c set capacity=new_capacity
      where c.id=target_class_id and c.gym_id=gym.id and c.capacity<>new_capacity;
  else
    update app.gym_group_classes c set cancelled_at=clock_timestamp(),published=false,revision=c.revision+1
      where c.gym_id=gym.id and c.id=target_class_id and c.revision=(payload->>'revision')::integer
        and c.starts_at>clock_timestamp() and c.cancelled_at is null;
    if not found then raise exception 'gym class changed' using errcode='40001'; end if;
    update app.gym_class_reservations r set status='gym-cancelled',cancelled_at=clock_timestamp()
      where r.class_id=target_class_id and r.gym_id=gym.id and r.status='reserved';
    insert into app.gym_workspace_commands values(gym.id,request_id,digest);
  end if;
end $$;

create function app.gym_class_booking_detail(requested_gym uuid, requested_class uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare gym app.gym_community_applications; class app.gym_group_classes;
  reservation app.gym_class_reservations; actor uuid; open_to_guests boolean; terms jsonb;
begin
  select * into gym from app.gym_community_applications g where g.id=requested_gym;
  if not found then return null; end if;
  select * into class from app.gym_group_classes c where c.id=requested_class and c.gym_id=gym.id;
  if not found then return null; end if;
  if app.authorized_actor_context_valid(null,gym.run_id,null) then
    actor:=current_setting('app.current_profile_id')::uuid;
    select * into reservation from app.gym_class_reservations r
      where r.gym_id=gym.id and r.class_id=class.id and r.run_id=gym.run_id and r.profile_id=actor
      order by r.created_at desc,r.id desc limit 1;
  end if;
  open_to_guests:=gym.status='approved' and gym.published and app.staff_account_active(gym.profile_id,gym.run_id)
    and class.published and class.starts_at>statement_timestamp();
  if not open_to_guests and reservation.id is null then return null; end if;
  terms:=case when open_to_guests then app.gym_class_projection(class.id) ||
      jsonb_build_object('gymName',gym.name,'location',gym.location_label)
    else reservation.terms || jsonb_build_object('revision',class.revision,'spotsLeft',0,'cancelledAt',class.cancelled_at) end;
  return terms || jsonb_build_object('gymId',gym.id,'isPublic',open_to_guests,
    'canReserve',open_to_guests and actor is distinct from gym.profile_id and actor is not null,
    'canCancel',coalesce(reservation.status='reserved' and class.starts_at>statement_timestamp(),false),
    'reservation',case when reservation.id is not null then jsonb_build_object('id',reservation.id,'status',reservation.status) end);
end $$;

create function app.change_gym_class_reservation(requested_gym uuid, requested_class uuid, requested_reservation uuid,
  intent text, expected_revision integer, expected_prior uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare gym app.gym_community_applications; class app.gym_group_classes;
  existing app.gym_class_reservations; actor uuid;
begin
  if not app.authorized_actor_context_valid(null,null,null) then return 'unavailable'; end if;
  if requested_reservation is null or coalesce(intent,'') not in ('reserve','cancel') then return 'unavailable'; end if;
  actor:=current_setting('app.current_profile_id')::uuid;
  -- Owners take the same gym lock before class edits or visibility changes.
  select * into gym from app.gym_community_applications g where g.id=requested_gym
    and g.run_id=current_setting('app.current_run_id')::uuid for update;
  if not found or gym.profile_id=actor then return 'unavailable'; end if;
  select * into class from app.gym_group_classes c where c.id=requested_class and c.gym_id=gym.id for update;
  if not found then return 'unavailable'; end if;
  select * into existing from app.gym_class_reservations r where r.id=requested_reservation
    and r.gym_id=gym.id and r.class_id=class.id and r.run_id=gym.run_id and r.profile_id=actor;
  if intent='cancel' then
    if not found then return 'unavailable'; end if;
    if existing.status<>'reserved' then return existing.status; end if;
    if class.starts_at<=clock_timestamp() then return 'closed'; end if;
    update app.gym_class_reservations r set status='cancelled',cancelled_at=clock_timestamp() where r.id=existing.id;
    return 'cancelled';
  end if;
  if found then return existing.status; end if;
  if class.starts_at<=clock_timestamp() then return 'closed'; end if;
  if gym.status<>'approved' or not gym.published or not app.staff_account_active(gym.profile_id,gym.run_id)
    or not class.published then return 'unavailable'; end if;
  select * into existing from app.gym_class_reservations r where r.gym_id=gym.id and r.class_id=class.id
    and r.run_id=gym.run_id and r.profile_id=actor order by r.created_at desc,r.id desc limit 1;
  if class.revision is distinct from expected_revision or existing.id is distinct from expected_prior
    or existing.status='reserved' then return 'changed'; end if;
  if (select count(*) from app.gym_class_reservations r where r.class_id=class.id and r.status='reserved')>=class.capacity then
    return 'full';
  end if;
  insert into app.gym_class_reservations(id,gym_id,class_id,run_id,profile_id,terms)
    values(requested_reservation,gym.id,class.id,gym.run_id,actor,
      (app.gym_class_projection(class.id)-'spotsLeft'-'capacity'-'revision'-'cancelledAt') ||
      jsonb_build_object('gymName',gym.name,'location',gym.location_label)) on conflict do nothing;
  if not found then return 'changed'; end if;
  return 'reserved';
end $$;

create function app.owned_gym_class_roster(requested_gym uuid, requested_class uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb; previous_group text := coalesce(current_setting('app.group_session_management',true),'');
begin
  if not app.authorized_actor_context_valid(null,null,null) then return null; end if;
  if not exists(select 1 from app.gym_community_applications g join app.gym_group_classes c on c.gym_id=g.id
    where g.id=requested_gym and c.id=requested_class and g.status='approved'
      and g.profile_id=current_setting('app.current_profile_id')::uuid and g.run_id=current_setting('app.current_run_id')::uuid
      and app.staff_account_active(g.profile_id,g.run_id)) then return null; end if;
  perform set_config('app.group_session_management','on',true);
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',p.display_name) order by r.created_at,r.id),'[]'::jsonb)
    into result from app.gym_class_reservations r join app.profiles p on p.id=r.profile_id
    where r.gym_id=requested_gym and r.class_id=requested_class and r.status='reserved';
  perform set_config('app.group_session_management',previous_group,true);
  return result;
end $$;

create function app.current_gym_class_bookings(after_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid; dataset uuid; cursor_at timestamptz;
begin
  if not app.authorized_actor_context_valid(null,null,null) then return null; end if;
  actor:=current_setting('app.current_profile_id')::uuid;
  dataset:=current_setting('app.current_run_id')::uuid;
  if after_id is not null then
    select r.created_at into cursor_at from app.gym_class_reservations r
      where r.id=after_id and r.profile_id=actor and r.run_id=dataset;
    if not found then return null; end if;
  end if;
  return (with page as materialized (
    select r.id,r.gym_id,r.status,r.created_at,r.terms from app.gym_class_reservations r
    where r.profile_id=actor and r.run_id=dataset and (after_id is null or (r.created_at,r.id)<(cursor_at,after_id))
    order by r.created_at desc,r.id desc limit 21
  ) select jsonb_build_object('items',coalesce((select jsonb_agg(
    p.terms || jsonb_build_object('gymId',p.gym_id,'reservationId',p.id,'status',p.status)
      order by p.created_at desc,p.id desc)
      from (select * from page order by created_at desc,id desc limit 20) p),'[]'::jsonb),
    'next',case when (select count(*) from page)>20 then
      (select id from page order by created_at desc,id desc offset 19 limit 1) end));
end $$;

alter function app.mutate_owned_gym_class(uuid,uuid,jsonb) owner to app_owner;
alter function app.gym_class_booking_detail(uuid,uuid) owner to app_owner;
alter function app.change_gym_class_reservation(uuid,uuid,uuid,text,integer,uuid) owner to app_owner;
alter function app.owned_gym_class_roster(uuid,uuid) owner to app_owner;
alter function app.current_gym_class_bookings(uuid) owner to app_owner;
revoke all on function app.mutate_owned_gym_class(uuid,uuid,jsonb), app.gym_class_booking_detail(uuid,uuid),
  app.change_gym_class_reservation(uuid,uuid,uuid,text,integer,uuid), app.owned_gym_class_roster(uuid,uuid),
  app.current_gym_class_bookings(uuid) from public, anon, authenticated, service_role, app_notification_worker, app_media_worker;
grant execute on function app.mutate_owned_gym_class(uuid,uuid,jsonb), app.gym_class_booking_detail(uuid,uuid),
  app.change_gym_class_reservation(uuid,uuid,uuid,text,integer,uuid), app.owned_gym_class_roster(uuid,uuid),
  app.current_gym_class_bookings(uuid) to app_runtime;
