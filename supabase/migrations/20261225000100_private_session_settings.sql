-- Private offerings add optional settings. Existing types, public v1 catalog
-- projections, command receipts and booking snapshots keep their legacy shape.
create function app.private_session_settings_valid(settings jsonb)
returns boolean
language plpgsql immutable
set search_path to ''
as $$
declare price_mode text; amount integer; capacity integer;
begin
  if jsonb_typeof(settings) is distinct from 'object'
    or not (settings ?& array['startsAt', 'priceMode', 'amountCents', 'totalCapacity'])
    or settings - array['startsAt', 'priceMode', 'amountCents', 'totalCapacity'] <> '{}'::jsonb
    or jsonb_typeof(settings->'startsAt') not in ('null', 'string')
    or jsonb_typeof(settings->'priceMode') is distinct from 'string'
  then return false; end if;
  if settings->>'startsAt' is not null and
    settings->>'startsAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:(00|15|30|45):00[.]000Z$'
  then return false; end if;
  if settings->>'totalCapacity' is not null then
    if jsonb_typeof(settings->'totalCapacity') <> 'number'
      or settings->>'totalCapacity' !~ '^[1-9][0-9]{0,9}$'
      then return false; end if;
    capacity := (settings->>'totalCapacity')::integer;
  end if;
  price_mode := settings->>'priceMode';
  if price_mode in ('paid', 'donation') then
    if jsonb_typeof(settings->'amountCents') is distinct from 'number'
      or settings->>'amountCents' !~ '^(0|[1-9][0-9]{0,9})$'
      then return false; end if;
    amount := (settings->>'amountCents')::integer;
    return price_mode = 'donation' or amount > 0;
  end if;
  return price_mode in ('request', 'free') and jsonb_typeof(settings->'amountCents') = 'null';
exception when numeric_value_out_of_range then return false;
end;
$$;
alter function app.private_session_settings_valid(jsonb) owner to app_owner;
revoke all on function app.private_session_settings_valid(jsonb) from public;

alter table app.coach_session_types
  add column private_settings jsonb,
  add constraint private_session_settings_check check (
    private_settings is null or (
      format = 'private' and app.private_session_settings_valid(private_settings)
      and (private_settings->>'startsAt' is null or default_location_id is not null)
    )
  );

alter table app.coach_availability_slots
  add column private_session_settings_snapshot jsonb;

alter table app.coach_private_bookings
  add column private_session_settings_snapshot jsonb;

-- A later reschedule must not replace the original accepted price.
create function app.capture_private_session_settings()
returns trigger
language plpgsql security definer
set search_path to ''
as $$
begin
  select s.private_session_settings_snapshot
    into new.private_session_settings_snapshot
  from app.coach_availability_slots s
  where s.id = new.slot_id and s.run_id = new.run_id and s.profile_id = new.coach_profile_id;
  return new;
end
$$;
alter function app.capture_private_session_settings() owner to app_owner;
revoke all on function app.capture_private_session_settings() from public;
create trigger capture_private_session_settings before insert on app.coach_private_bookings
  for each row execute function app.capture_private_session_settings();

create index coach_slots_typed_capacity_idx on app.coach_availability_slots
  (run_id, profile_id, session_type_id, id) where session_type_id is not null;

create index coach_private_bookings_typed_capacity_idx on app.coach_private_bookings
  (slot_id, id) where status in ('confirmed', 'cancellation-requested', 'completed');

-- Callers already enter the scheduling context and hold the coach lock for writes.
-- Pending requests do not reserve capacity. A cancellation releases its place.
create function app.private_session_has_capacity(
  dataset uuid, coach uuid, type_id uuid, total_limit integer, ignored_booking uuid default null
) returns boolean
language sql stable
set search_path to ''
as $$
  select case when total_limit is null then true else not exists (
    select 1
    from app.coach_availability_slots s
    join app.coach_private_bookings b
      on b.slot_id = s.id and b.run_id = s.run_id and b.coach_profile_id = s.profile_id
    where s.run_id = dataset and s.profile_id = coach and s.session_type_id = type_id
      and b.status in ('confirmed', 'cancellation-requested', 'completed')
      and b.id is distinct from ignored_booking
    offset (total_limit - 1) limit 1
  ) end
$$;
alter function app.private_session_has_capacity(uuid, uuid, uuid, integer, uuid) owner to app_owner;
revoke all on function app.private_session_has_capacity(uuid, uuid, uuid, integer, uuid) from public;

CREATE OR REPLACE FUNCTION app.mutate_owned_coach_session_type(command_id uuid, payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare actor_run uuid;actor_profile uuid;c app.coach_profiles%rowtype;application_status text;
  prior app.coach_session_type_commands%rowtype;t app.coach_session_types%rowtype;answer jsonb;kind text;
  settings jsonb; starts_at timestamptz; ends_at timestamptz; local_start timestamp;
begin
  if not app.authorized_actor_context_valid(null,null,null) then raise exception 'session type forbidden' using errcode='42501'; end if;
  actor_run:=current_setting('app.current_run_id')::uuid;actor_profile:=current_setting('app.current_profile_id')::uuid;
  if command_id is null or jsonb_typeof(payload) is distinct from 'object' then raise exception 'session type invalid' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(concat(actor_run::text,':',actor_profile::text),0));
  perform set_config('app.coach_profile_management','on',true);
  perform set_config('app.coach_application_management','on',true);
  perform set_config('app.coach_training_location_management','on',true);
  select p.* into c from app.coach_profiles p where p.run_id=actor_run and p.profile_id=actor_profile for update;
  select a.status into application_status from app.coach_applications a where a.profile_id=actor_profile for share;
  if c.profile_id is null or (not c.is_demo and coalesce(application_status,'') not in ('pending','approved','rejected')) then raise exception 'session type forbidden' using errcode='42501'; end if;
  select * into prior from app.coach_session_type_commands r where r.run_id=actor_run and r.coach_profile_id=actor_profile and r.command_id=mutate_owned_coach_session_type.command_id;
  if found then
    if prior.payload<>payload then raise exception 'session type altered retry' using errcode='P0001'; end if;
    perform set_config('app.coach_profile_management','off',true);perform set_config('app.coach_application_management','off',true);perform set_config('app.coach_training_location_management','off',true);
    return prior.result;
  end if;
  kind:=payload->>'action';
  if (kind='defaults' and payload<>'{"action":"defaults"}'::jsonb)
    or (kind in ('archive','restore') and ((payload-array['action','id','expectedRevision'])<>'{}'::jsonb or jsonb_typeof(payload->'id') is distinct from 'string' or jsonb_typeof(payload->'expectedRevision') is distinct from 'number' or (payload->>'expectedRevision')!~'^[0-9]+$'))
    or (kind='save' and ((payload-array['action','id','expectedRevision','format','name','description','color','durationMinutes','defaultLocationId','bookable','privateSettings'])<>'{}'::jsonb
      or jsonb_typeof(payload->'id') is distinct from 'string' or jsonb_typeof(payload->'expectedRevision') is distinct from 'number' or (payload->>'expectedRevision')!~'^(-1|[0-9]+)$'
      or jsonb_typeof(payload->'name') is distinct from 'string' or jsonb_typeof(payload->'description') is distinct from 'string' or jsonb_typeof(payload->'format') is distinct from 'string'
      or jsonb_typeof(payload->'color') is distinct from 'string' or jsonb_typeof(payload->'durationMinutes') is distinct from 'number' or (payload->>'durationMinutes')!~'^(60|75|90)$'
      or not (payload ? 'defaultLocationId') or jsonb_typeof(payload->'defaultLocationId') not in ('null','string') or jsonb_typeof(payload->'bookable') is distinct from 'boolean')) then
    raise exception 'session type invalid payload' using errcode='22023';
  end if;
  if kind='defaults' then
    if (select count(*) from app.coach_session_types s where s.run_id=actor_run and s.coach_profile_id=actor_profile)>0 then raise exception 'session type catalog is not empty' using errcode='P0001'; end if;
    insert into app.coach_session_types(run_id,coach_profile_id,format,name,color) values
      (actor_run,actor_profile,'private','Private session','#2563eb'),(actor_run,actor_profile,'group','Group session','#16a34a');
    select jsonb_agg(app.session_type_json(s) order by s.format,s.id) into answer from app.coach_session_types s where s.run_id=actor_run and s.coach_profile_id=actor_profile;
  elsif kind in ('save','archive','restore') then
    if kind='save' and (payload->>'expectedRevision')::integer=-1 then
      if (select count(*) from app.coach_session_types s where s.run_id=actor_run and s.coach_profile_id=actor_profile)>=50 then raise exception 'session type limit' using errcode='22023'; end if;
      insert into app.coach_session_types(id,run_id,coach_profile_id,format,name) values((payload->>'id')::uuid,actor_run,actor_profile,payload->>'format',payload->>'name') returning * into t;
    else
      select * into t from app.coach_session_types s where s.id=(payload->>'id')::uuid and s.run_id=actor_run and s.coach_profile_id=actor_profile for update;
      if not found then raise exception 'session type forbidden' using errcode='42501'; end if;
      if t.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'session type stale revision' using errcode='P0001'; end if;
    end if;
    if kind='save' then
      if t.format is distinct from payload->>'format' or t.archived then raise exception 'session type invalid format or archived' using errcode='22023'; end if;
      if payload->>'defaultLocationId' is not null and not exists(select 1 from app.coach_training_locations l where l.run_id=actor_run and l.profile_id=actor_profile and l.id=(payload->>'defaultLocationId')::uuid and l.status='active') then raise exception 'session type invalid venue' using errcode='22023'; end if;
      if payload ? 'privateSettings' then
        settings := payload->'privateSettings';
        if t.format <> 'private' or not app.private_session_settings_valid(settings) then
          raise exception 'private session settings are invalid' using errcode='22023';
        end if;
      else
        settings := t.private_settings;
      end if;
      if settings->>'startsAt' is not null then
        if payload->>'defaultLocationId' is null then
          raise exception 'a dated private session requires a venue' using errcode='22023';
        end if;
        if settings->>'startsAt' is distinct from t.private_settings->>'startsAt'
          or (payload->>'defaultLocationId')::uuid is distinct from t.default_location_id
          or (payload->>'durationMinutes')::integer is distinct from t.duration_minutes then
          starts_at := (settings->>'startsAt')::timestamptz;
          ends_at := starts_at + make_interval(mins => (payload->>'durationMinutes')::integer);
          local_start := starts_at at time zone 'Europe/Berlin';
          if starts_at <= clock_timestamp()
            or (ends_at at time zone 'Europe/Berlin')::date <> local_start::date
            or not app.coach_local_time_is_unambiguous(local_start, 'Europe/Berlin')
            or not app.coach_local_time_is_unambiguous(ends_at at time zone 'Europe/Berlin', 'Europe/Berlin')
            or not exists (
              select 1 from app.coach_training_locations l
              where l.run_id = actor_run and l.profile_id = actor_profile
                and l.id = (payload->>'defaultLocationId')::uuid and l.status = 'active'
                and l.timezone = 'Europe/Berlin'
            ) then
            raise exception 'private session start or venue is invalid' using errcode='22023';
          end if;
        end if;
      end if;
      update app.coach_session_types s set name=btrim(payload->>'name'),description=payload->>'description',color=payload->>'color',duration_minutes=(payload->>'durationMinutes')::integer,
        default_location_id=(payload->>'defaultLocationId')::uuid,bookable=(payload->>'bookable')::boolean,private_settings=settings,revision=s.revision+1,updated_at=clock_timestamp() where s.id=t.id returning * into t;
    else
      update app.coach_session_types s set archived=(kind='archive'),revision=s.revision+1,updated_at=clock_timestamp() where s.id=t.id returning * into t;
    end if;
    answer:=jsonb_build_array(app.session_type_json(t));
  else raise exception 'session type invalid command' using errcode='22023'; end if;
  insert into app.coach_session_type_commands values(actor_run,actor_profile,command_id,payload,answer);
  perform set_config('app.coach_profile_management','off',true);perform set_config('app.coach_application_management','off',true);perform set_config('app.coach_training_location_management','off',true);
  return answer;
exception when others then
  perform set_config('app.coach_profile_management','off',true);perform set_config('app.coach_application_management','off',true);perform set_config('app.coach_training_location_management','off',true);
  raise;
end $_$;

CREATE OR REPLACE FUNCTION app.typed_session_fit_checks(dataset uuid, coach uuid, type_id uuid, type_revision integer, venue_id uuid, from_time timestamp with time zone, to_time timestamp with time zone, ignore_booking uuid, require_working_hours boolean) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare t app.coach_session_types;venue app.coach_training_locations;step_time timestamptz;local_day date;
begin
 select * into t from app.coach_session_types where id=type_id and run_id=dataset and coach_profile_id=coach;
 select * into venue from app.coach_training_locations where id=venue_id and run_id=dataset and profile_id=coach and status='active' and timezone='Europe/Berlin';
 if t.id is null or venue.id is null or t.archived or (not t.bookable and not app.authorized_actor_context_valid(coach,dataset,null)) or t.format<>'private' or t.revision<>type_revision or (t.default_location_id is not null and t.default_location_id<>venue.id and not app.authorized_actor_context_valid(coach,dataset,null))
   or (extract(epoch from to_time-from_time)/60<>t.duration_minutes and not app.authorized_actor_context_valid(coach,dataset,null))
   or extract(epoch from to_time-from_time)/60 not in (60,75,90) or extract(epoch from from_time)::bigint%900<>0
   or from_time<=clock_timestamp() or (from_time at time zone venue.timezone)::date not between (clock_timestamp() at time zone venue.timezone)::date and (clock_timestamp() at time zone venue.timezone)::date+29
   or not app.group_coach_enabled(dataset,coach,true)
   or (venue.location_kind='gym' and not exists(select 1 from app.gyms g where g.run_id=dataset and g.id=venue.selected_gym_id and g.status='active'))
   then return false;end if;
 local_day:=(from_time at time zone venue.timezone)::date;
 if (to_time at time zone venue.timezone)::date<>local_day or not app.coach_local_time_is_unambiguous(from_time at time zone venue.timezone,venue.timezone) or not app.coach_local_time_is_unambiguous(to_time at time zone venue.timezone,venue.timezone) then return false;end if;
 if not app.private_session_has_capacity(dataset, coach, t.id, (t.private_settings->>'totalCapacity')::integer, ignore_booking) then
   return false;
 end if;
 if require_working_hours and t.private_settings->>'startsAt' is not null then
   if from_time <> (t.private_settings->>'startsAt')::timestamptz
     or venue.id is distinct from t.default_location_id
     or to_time <> from_time + make_interval(mins => t.duration_minutes)
     or exists (
       select 1 from app.coach_availability_date_overrides d
       where d.run_id = dataset and d.profile_id = coach and d.local_date = local_day and d.mode = 'unavailable'
     )
   then return false; end if;
 elsif require_working_hours then
 for step_time in select generate_series(from_time,to_time-interval '15 minutes',interval '15 minutes') loop
   if not exists(select 1 from app.effective_coach_hours(dataset,coach,local_day) h where h.location_id=venue.id and h.hour_timezone=venue.timezone
     and step_time>=(local_day+h.local_start) at time zone venue.timezone and step_time+interval '15 minutes'<=(local_day+h.local_start+interval '1 hour') at time zone venue.timezone) then return false;end if;
 end loop;
 end if;
 if exists(select 1 from app.coach_private_bookings b where b.run_id=dataset and b.coach_profile_id=coach and b.id is distinct from ignore_booking and b.status='confirmed' and tstzrange(b.scheduled_start_at,b.scheduled_end_at,'[)')&&tstzrange(from_time,to_time,'[)'))
   or exists(select 1 from app.coach_availability_slots s where s.run_id=dataset and s.profile_id=coach and (s.status='held' or (s.status='withdrawn' and s.closure_reason='manual')) and not exists(select 1 from app.coach_private_bookings b where b.id=ignore_booking and b.slot_id=s.id) and tstzrange(s.starts_at,s.ends_at,'[)')&&tstzrange(from_time,to_time,'[)'))
   or app.group_time_reserved(dataset,coach,from_time,to_time) then return false;end if;
 return true;
end $$;

CREATE OR REPLACE FUNCTION app.typed_session_slot(type_id uuid, type_revision integer, venue_id uuid, from_time timestamp with time zone, duration integer DEFAULT NULL::integer, ignore_booking uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare t app.coach_session_types;v record;slot_id uuid;to_time timestamptz;
begin
 select * into strict t from app.coach_session_types where id=type_id;
 select l.*,g.name gym_name into strict v from app.coach_training_locations l left join app.gyms g on g.run_id=l.run_id and g.id=l.selected_gym_id where l.id=venue_id;
 to_time:=from_time+make_interval(mins=>coalesce(duration,t.duration_minutes));
 if not app.typed_session_fits(t.run_id,t.coach_profile_id,t.id,type_revision,v.id,from_time,to_time,ignore_booking) then raise exception 'typed booking time changed' using errcode='P0001';end if;
 select s.id into slot_id from app.coach_availability_slots s where s.run_id=t.run_id and s.profile_id=t.coach_profile_id and s.session_type_id=t.id and s.session_type_snapshot->>'revision'=type_revision::text and s.coach_training_location_id=v.id and s.starts_at=from_time and s.ends_at=to_time and s.status='open' order by s.id limit 1;
 if slot_id is not null then return slot_id;end if;
 insert into app.coach_availability_slots(run_id,profile_id,starts_at,ends_at,coach_timezone,status,location_kind,selected_gym_id,gym_name,public_location_label,latitude,longitude,location_source,location_provider,location_confirmed_at,coach_training_location_id,training_location_name,policy_revision,session_type_id,session_type_snapshot,replacement_booking_id,private_session_settings_snapshot)
 values(t.run_id,t.coach_profile_id,from_time,to_time,v.timezone,'open',v.location_kind,v.selected_gym_id,v.gym_name,v.public_location_label,v.latitude,v.longitude,v.location_source,v.location_provider,v.location_confirmed_at,v.id,v.public_name,0,t.id,app.session_type_json(t)||jsonb_build_object('durationMinutes',coalesce(duration,t.duration_minutes)),ignore_booking,t.private_settings) returning id into slot_id;
 return slot_id;
end $$;

CREATE OR REPLACE FUNCTION app.public_session_type_times(slug text, type_id uuid, venue_id uuid, local_date date) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET jit TO 'off'
    AS $$
declare flags jsonb;t app.coach_session_types;at_time timestamptz;candidate jsonb;answer jsonb:='[]';
begin
 if local_date is null or local_date not between (clock_timestamp() at time zone 'Europe/Berlin')::date and (clock_timestamp() at time zone 'Europe/Berlin')::date+29 then raise exception 'typed booking invalid date' using errcode='22023';end if;
 flags:=app.availability_enter();
 select s.* into t from app.coach_session_types s join app.coach_profiles c on c.run_id=s.run_id and c.profile_id=s.coach_profile_id where c.public_slug=slug and s.id=type_id and app.coach_website_is_public(c.run_id,c.profile_id);
 if t.id is null then perform app.availability_leave(flags);return answer;end if;
 perform pg_advisory_xact_lock(hashtextextended(concat(t.run_id::text,':',t.coach_profile_id::text),0));
 for at_time in
   with hours as materialized (
     select * from app.effective_coach_hours(t.run_id,t.coach_profile_id,local_date)
   ), candidates as (
     select distinct
       (local_date+h.local_start+make_interval(mins=>step.offset_minutes))
         at time zone h.hour_timezone as starts_at
     from hours h cross join (values(0),(15),(30),(45)) step(offset_minutes)
     where h.location_id=venue_id and h.hour_timezone='Europe/Berlin'
       and t.private_settings->>'startsAt' is null
     union all
     select (t.private_settings->>'startsAt')::timestamptz
     where t.private_settings->>'startsAt' is not null
       and t.default_location_id = venue_id
       and ((t.private_settings->>'startsAt')::timestamptz at time zone 'Europe/Berlin')::date = local_date
   )
   select starts_at from candidates
   where starts_at between (local_date::timestamp at time zone 'Europe/Berlin')
     and (((local_date + 1)::timestamp at time zone 'Europe/Berlin') - interval '1 second')
   order by starts_at
 loop
   if app.typed_session_fits(t.run_id,t.coach_profile_id,t.id,t.revision,venue_id,at_time,at_time+make_interval(mins=>t.duration_minutes)) then
     candidate:=jsonb_build_object('startsAt',at_time,'endsAt',at_time+make_interval(mins=>t.duration_minutes));answer:=answer||jsonb_build_array(candidate);
   end if;
 end loop;
 perform app.availability_leave(flags);return answer;
exception when others then perform app.availability_leave(flags);raise;end $$;

CREATE OR REPLACE FUNCTION app.public_private_schedule_preview(slug text) RETURNS TABLE(local_date date, open_slots integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET jit TO 'off'
    AS $$
declare coach record; flags jsonb; target_date date; day_offset integer;
begin
  select c.run_id,c.profile_id into coach from app.coach_profiles c
  where c.public_slug=slug and app.coach_website_is_public(c.run_id,c.profile_id);
  if not found then return; end if;
  flags:=app.availability_enter();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(coach.run_id::text||':'||coach.profile_id::text,0));
  for day_offset in 0..6 loop
    target_date:=(pg_catalog.statement_timestamp() at time zone 'Europe/Berlin')::date+day_offset;
    return query
    with eligible as materialized (
      select t.id as type_id,t.revision,t.duration_minutes,l.id as venue_id,
        (t.private_settings->>'startsAt')::timestamptz as fixed_start
      from app.coach_session_types t
      join app.coach_training_locations l on l.run_id=t.run_id and l.profile_id=t.coach_profile_id
        and (t.default_location_id is null or t.default_location_id=l.id)
      where t.run_id=coach.run_id and t.coach_profile_id=coach.profile_id
        and t.format='private' and t.bookable and not t.archived
        and l.status='active' and l.timezone='Europe/Berlin'
        and app.private_session_has_capacity(t.run_id,t.coach_profile_id,t.id,
          (t.private_settings->>'totalCapacity')::integer)
    ), offers as materialized (
      -- For working-hours offerings, only the shortest eligible type per
      -- venue can add starts. Dated offerings are counted independently.
      select distinct on (e.venue_id) e.type_id,e.revision,e.duration_minutes,e.venue_id
      from eligible e where e.fixed_start is null
      order by e.venue_id,e.duration_minutes,e.type_id
    ), hours as materialized (
      select * from app.effective_coach_hours(coach.run_id,coach.profile_id,target_date)
    ), candidates as materialized (
      select distinct o.type_id,o.revision,o.duration_minutes,o.venue_id,
        (target_date+h.local_start+pg_catalog.make_interval(mins=>step.offset_minutes)) at time zone h.hour_timezone as starts_at
      from offers o join hours h on h.location_id=o.venue_id
      cross join (values(0),(15),(30),(45)) as step(offset_minutes)
      union all
      select e.type_id,e.revision,e.duration_minutes,e.venue_id,e.fixed_start
      from eligible e where (e.fixed_start at time zone 'Europe/Berlin')::date = target_date
    )
    select target_date,pg_catalog.count(distinct candidate.starts_at)::integer
    from candidates candidate
    where app.typed_session_fits(coach.run_id,coach.profile_id,candidate.type_id,candidate.revision,
      candidate.venue_id,candidate.starts_at,candidate.starts_at+pg_catalog.make_interval(mins=>candidate.duration_minutes));
  end loop;
  perform app.availability_leave(flags);
exception when others then
  if flags is not null then perform app.availability_leave(flags); end if;
  raise;
end $$;

-- Preserve the v1 functions for existing clients and historical snapshots.
create function app.public_session_type_catalog_with_settings(slug text)
returns jsonb
language sql stable security definer
set search_path to ''
as $$
  select jsonb_set(base.catalog, '{types}', coalesce((
    select jsonb_agg(
      entry.value || case when t.private_settings is null then '{}'::jsonb
        else jsonb_build_object('privateSettings', t.private_settings) end
      order by entry.ordinal
    )
    from jsonb_array_elements(base.catalog->'types') with ordinality as entry(value, ordinal)
    join app.coach_session_types t on t.id = (entry.value->>'id')::uuid
  ), '[]'::jsonb))
  from (select app.public_session_type_catalog(slug) as catalog) base
  where base.catalog is not null
$$;
alter function app.public_session_type_catalog_with_settings(text) owner to postgres;
revoke all on function app.public_session_type_catalog_with_settings(text) from public;
grant execute on function app.public_session_type_catalog_with_settings(text) to app_runtime;

create function app.current_training_session_type_with_settings(source text, source_id uuid)
returns jsonb
language plpgsql security definer
set search_path to ''
as $$
declare flags jsonb; actor uuid; dataset uuid; answer jsonb; settings jsonb;
begin
  if not app.authorized_actor_context_valid(null, null, null) then return null; end if;
  actor := current_setting('app.current_profile_id')::uuid;
  dataset := current_setting('app.current_run_id')::uuid;
  flags := app.availability_enter();
  if source = 'booking' then
    select s.session_type_snapshot, b.private_session_settings_snapshot into answer, settings
    from app.coach_private_bookings b
    join app.coach_availability_slots s on s.id = b.slot_id
    where b.id = source_id and b.run_id = dataset and actor in (b.coach_profile_id, b.client_profile_id);
  elsif source = 'request' then
    select s.session_type_snapshot, s.private_session_settings_snapshot into answer, settings
    from app.coach_booking_requests r
    join app.coach_availability_slots s on s.id = r.slot_id
    where r.id = source_id and r.run_id = dataset and actor in (r.coach_profile_id, r.client_profile_id);
  end if;
  perform app.availability_leave(flags);
  return case when settings is null then answer
    else answer || jsonb_build_object('privateSettings', settings) end;
exception when others then perform app.availability_leave(flags); raise;
end
$$;
alter function app.current_training_session_type_with_settings(text, uuid) owner to app_owner;
revoke all on function app.current_training_session_type_with_settings(text, uuid) from public;
grant execute on function app.current_training_session_type_with_settings(text, uuid) to app_runtime;
