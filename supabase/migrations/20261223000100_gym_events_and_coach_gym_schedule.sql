-- MOV-476: classify gym listings without changing existing reservations or history.
alter table app.gym_group_classes
  add column kind text not null default 'class' check (kind in ('class','event')),
  add column description text not null default ''
    check (char_length(description)<=2000 and (kind='event' or description=''));

create or replace function app.guard_booked_gym_class() returns trigger
language plpgsql security definer set search_path = '' as $$
declare reserved_count integer;
begin
  if old.cancelled_at is not null then
    raise exception 'this gym class has been cancelled' using errcode = '40001';
  end if;
  select count(*) into reserved_count from app.gym_class_reservations r
    where r.class_id = old.id and r.status = 'reserved';
  if new.capacity < reserved_count or (reserved_count > 0 and
    (new.name, new.instructor_id, new.starts_at, new.duration_minutes, new.amount_cents, new.kind, new.description)
    is distinct from (old.name, old.instructor_id, old.starts_at, old.duration_minutes, old.amount_cents, old.kind, old.description)) then
    raise exception 'existing reservations protect this class' using errcode = '40001';
  end if;
  return new;
end $$;

create or replace function app.gym_class_projection(class_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id',c.id,'name',c.name,'instructor',m.name,'startsAt',c.starts_at,
    'durationMinutes',c.duration_minutes,'amountCents',c.amount_cents,'capacity',c.capacity,'revision',c.revision,
    'spotsLeft',c.capacity - (select count(*) from app.gym_class_reservations r where r.class_id=c.id and r.status='reserved'),
    'cancelledAt',c.cancelled_at,'kind',c.kind,'description',c.description)
  from app.gym_group_classes c join app.gym_team_members m on m.gym_id=c.gym_id and m.id=c.instructor_id
  where c.id=class_id
$$;

create or replace function app.gym_workspace_classes(requested_gym uuid, owner_view boolean) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(app.gym_class_projection(row.id) ||
    case
      when owner_view then jsonb_build_object('instructorId',row.instructor_id,'published',row.published,'revision',row.revision)
      else coalesce(app.gym_class_public_coach(row.gym_id,row.instructor_id),'{}'::jsonb)
    end order by row.starts_at,row.id),'[]'::jsonb)
  from (
    select c.id,c.starts_at,c.gym_id,c.instructor_id,c.published,c.revision from app.gym_group_classes c
    where c.gym_id=requested_gym and (owner_view or (c.published and c.kind='class' and c.cancelled_at is null)) and c.starts_at>statement_timestamp()
    order by c.starts_at,c.id limit 50
  ) row
$$;

create or replace function app.public_gym_workspace(requested_gym uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('classes',app.gym_workspace_classes(g.id,false),'events',(
    select coalesce(jsonb_agg(app.gym_class_projection(c.id) order by c.starts_at,c.id),'[]'::jsonb)
    from app.gym_group_classes c
    where c.gym_id=g.id and c.kind='event' and c.published
      and c.cancelled_at is null and c.starts_at>statement_timestamp()
  ),'appointments',(
    select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,
      'description',a.description,'offers',current_offers.items) order by lower(a.name),a.id),'[]'::jsonb)
    from app.gym_appointments a
    join lateral (
      select jsonb_agg(e.projection order by e.projection->>'coachName',e.member_id) items
      from app.gym_appointment_offers o
      join app.gym_workspace_eligible_offers(g.id) e on e.member_id=o.member_id and e.type_id=o.type_id
      where o.gym_id=g.id and o.appointment_id=a.id
    ) current_offers on current_offers.items is not null
    where a.gym_id=g.id and a.published
  ))
  from app.gym_community_applications g where g.id=requested_gym and g.published and g.status='approved'
    and app.staff_account_active(g.profile_id,g.run_id)
$$;

create or replace function app.mutate_owned_gym_class(requested_gym uuid, request_id uuid, payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare gym app.gym_community_applications;
  prior bytea; digest bytea; target_class_id uuid; new_capacity integer;
  requested_kind text; requested_description text; current_kind text;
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
    if (payload ? 'kind' and (jsonb_typeof(payload->'kind') is distinct from 'string'
      or payload->>'kind' not in ('class','event')))
      or (payload ? 'description' and (jsonb_typeof(payload->'description') is distinct from 'string'
        or char_length(payload->>'description')>2000)) then
      raise exception 'invalid gym activity' using errcode='22023';
    end if;
    select c.kind into current_kind from app.gym_group_classes c
      where c.id=target_class_id and c.gym_id=gym.id;
    requested_kind:=coalesce(payload->>'kind',current_kind,'class');
    requested_description:=btrim(payload->>'description');
    if current_kind is not null and current_kind<>requested_kind then
      raise exception 'gym activity kind cannot change' using errcode='40001';
    end if;
    if requested_kind='class' and coalesce(requested_description,'')<>'' then
      raise exception 'descriptions are for gym events' using errcode='22023';
    end if;
    perform app.mutate_gym_workspace(requested_gym,request_id,payload);
    update app.gym_group_classes c set capacity=new_capacity,kind=requested_kind,
      description=coalesce(requested_description,c.description)
      where c.id=target_class_id and c.gym_id=gym.id and
        (c.capacity,c.kind,c.description) is distinct from
        (new_capacity,requested_kind,coalesce(requested_description,c.description));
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

create or replace function app.public_gym_activities(
  requested_dates date[], requested_categories text[], minimum_cents integer, maximum_cents integer,
  after_start timestamptz, after_id uuid, requested_kind text
) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',c.id,'name',c.name,'instructor',m.name,
    'startsAt',c.starts_at,'kind',c.kind,'description',c.description,'amountCents',c.amount_cents,'gym',app.gym_community_projection(g))
  from app.gym_group_classes c
  join app.gym_community_applications g on g.id=c.gym_id
  join app.gym_team_members m on m.gym_id=c.gym_id and m.id=c.instructor_id
  where c.published and c.cancelled_at is null and c.starts_at>statement_timestamp()
    and (requested_kind is null or c.kind=requested_kind)
    and g.status='approved' and g.published and app.staff_account_active(g.profile_id,g.run_id)
    and cardinality(requested_dates) between 0 and 14 and cardinality(requested_categories) between 0 and 8
    and (cardinality(requested_dates)=0 or (c.starts_at at time zone 'Europe/Berlin')::date=any(requested_dates))
    and (cardinality(requested_categories)=0 or g.disciplines && requested_categories)
    and c.amount_cents>=minimum_cents and (maximum_cents is null or c.amount_cents<=maximum_cents)
    and ((after_start is null and after_id is null) or (c.starts_at,c.id)>(after_start,after_id))
  order by c.starts_at,c.id limit 101;
$$;
alter function app.public_gym_activities(date[],text[],integer,integer,timestamptz,uuid,text) owner to app_owner;
revoke all on function app.public_gym_activities(date[],text[],integer,integer,timestamptz,uuid,text)
  from public,anon,authenticated,service_role,app_notification_worker,app_media_worker;
grant execute on function app.public_gym_activities(date[],text[],integer,integer,timestamptz,uuid,text) to app_runtime;

create or replace function app.public_gym_classes(
  requested_dates date[], requested_categories text[], minimum_cents integer, maximum_cents integer,
  after_start timestamptz, after_id uuid
) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select value - 'kind' - 'description' from app.public_gym_activities(
    requested_dates,requested_categories,minimum_cents,maximum_cents,after_start,after_id,'class'
  ) value;
$$;

-- Use the same public identity rules as the gym's instructor link. No actor, invite,
-- or participant data leaves this projection.
create function app.public_coach_gym_classes(requested_coach uuid) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',c.id,'name',c.name,'startsAt',c.starts_at,
    'amountCents',c.amount_cents,'gymId',g.id,'gymName',g.name)
  from app.coach_profiles coach
  join app.gym_team_members m on m.linked_profile_id=coach.profile_id and m.run_id=coach.run_id
  join app.gym_community_applications g on g.id=m.gym_id and g.run_id=m.run_id
  join app.gym_group_classes c on c.gym_id=g.id and c.instructor_id=m.id
  where coach.profile_id=requested_coach and coach.marketplace_listed
    and app.staff_account_active(coach.profile_id,coach.run_id)
    and app.coach_website_is_public(coach.run_id,coach.profile_id)
    and g.status='approved' and g.published and app.staff_account_active(g.profile_id,g.run_id)
    and c.kind='class' and c.published and c.cancelled_at is null and c.starts_at>statement_timestamp()
  order by c.starts_at,c.id limit 50;
$$;
alter function app.public_coach_gym_classes(uuid) owner to postgres;
revoke all on function app.public_coach_gym_classes(uuid)
  from public,anon,authenticated,service_role,app_notification_worker,app_media_worker;
grant execute on function app.public_coach_gym_classes(uuid) to app_runtime;
