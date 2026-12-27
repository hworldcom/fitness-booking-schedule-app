-- Offer any positive quarter-hour range within a single Berlin date for a dated private type.
-- Legacy recurring durations and legacy credit-backed bookings retain their existing limits.
create function app.dated_private_session_range(starts_at timestamptz, ends_at timestamptz)
returns boolean
language sql immutable strict
set search_path to ''
as $$
  select starts_at < ends_at
    and mod(extract(epoch from starts_at), 900) = 0
    and mod(extract(epoch from ends_at), 900) = 0
    and (starts_at at time zone 'Europe/Berlin')::date = (ends_at at time zone 'Europe/Berlin')::date
$$;
alter function app.dated_private_session_range(timestamptz, timestamptz) owner to app_owner;
revoke all on function app.dated_private_session_range(timestamptz, timestamptz) from public;

create function app.private_booking_slot_in_horizon(slot app.coach_availability_slots, at_time timestamptz)
returns boolean
language sql stable
set search_path to ''
as $$
  select app.availability_in_horizon(slot.starts_at, slot.ends_at, at_time)
    or coalesce(slot.session_type_id is not null
      and slot.private_session_settings_snapshot->>'startsAt' is not null
      and app.dated_private_session_range(slot.starts_at, slot.ends_at)
      and slot.starts_at > at_time
      and (slot.starts_at at time zone 'Europe/Berlin')::date between
        (at_time at time zone 'Europe/Berlin')::date and (at_time at time zone 'Europe/Berlin')::date + 29,
      false)
$$;
alter function app.private_booking_slot_in_horizon(app.coach_availability_slots, timestamptz) owner to app_owner;
revoke all on function app.private_booking_slot_in_horizon(app.coach_availability_slots, timestamptz) from public;

create function app.private_booking_slot_request_eligibility(slot app.coach_availability_slots)
returns text
language sql
set search_path to ''
as $$
  select case
    when not app.private_booking_slot_in_horizon(slot, clock_timestamp()) then 'unavailable'
    when slot.status = 'booked' then 'booked'
    when slot.status = 'withdrawn' then 'withdrawn'
    when slot.status = 'open' then 'requestable'
    else 'unavailable' end
$$;
alter function app.private_booking_slot_request_eligibility(app.coach_availability_slots) owner to app_owner;
revoke all on function app.private_booking_slot_request_eligibility(app.coach_availability_slots) from public;

alter table app.coach_session_types
  drop constraint coach_session_types_duration_minutes_check,
  add constraint coach_session_types_duration_minutes_check check (
    duration_minutes in (60, 75, 90)
    or (format = 'private' and private_settings->>'startsAt' is not null
      and duration_minutes between 15 and 1485 and duration_minutes % 15 = 0)
  );

alter table app.coach_availability_slots
  drop constraint coach_availability_slots_duration_check,
  add constraint coach_availability_slots_duration_check check (
    (ends_at - starts_at between interval '30 minutes' and interval '3 hours'
      and extract(epoch from ends_at - starts_at)::bigint % 900 = 0)
    or (session_type_id is not null and private_session_settings_snapshot->>'startsAt' is not null
      and app.dated_private_session_range(starts_at, ends_at))
  );

alter table app.coach_booking_requests
  drop constraint coach_booking_requests_time_check,
  add constraint coach_booking_requests_time_check check (
    (extract(epoch from scheduled_end_at - scheduled_start_at) / 60 in (60, 75, 90)
      or app.dated_private_session_range(scheduled_start_at, scheduled_end_at))
    and decision_deadline_at > created_at and decision_deadline_at <= scheduled_start_at
  );

alter table app.coach_private_bookings
  drop constraint coach_private_bookings_time_check,
  add constraint coach_private_bookings_time_check check (
    (extract(epoch from scheduled_end_at - scheduled_start_at) / 60 in (60, 75, 90)
      or (credit_projection_id is null and app.dated_private_session_range(scheduled_start_at, scheduled_end_at)))
    and early_return_until <= scheduled_start_at and hold_expires_at > created_at
  );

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
      or jsonb_typeof(payload->'color') is distinct from 'string' or jsonb_typeof(payload->'durationMinutes') is distinct from 'number' or (payload->>'durationMinutes')!~'^[0-9]{2,4}$'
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
      if (payload->>'durationMinutes')::integer not in (60, 75, 90)
        and (settings->>'startsAt' is null or (payload->>'durationMinutes')::integer not between 15 and 1485
          or (payload->>'durationMinutes')::integer % 15 <> 0) then
        raise exception 'private session duration is invalid' using errcode='22023';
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
   or (extract(epoch from to_time-from_time)/60 not in (60,75,90)
     and not (t.private_settings->>'startsAt' is not null
       and extract(epoch from to_time-from_time)/60 = t.duration_minutes
       and app.dated_private_session_range(from_time,to_time)))
   or extract(epoch from from_time)::bigint%900<>0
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

CREATE OR REPLACE FUNCTION app.coach_session_booking(command_id uuid, payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET jit TO 'off'
    AS $_$
declare flags jsonb;actor uuid;dataset uuid;t app.coach_session_types;b app.coach_private_bookings;prior app.session_booking_commands;
  intent_saved boolean:=false; target_slot uuid;old_slot app.coach_availability_slots;s app.coach_availability_slots;created_id uuid;answer jsonb;athlete uuid;action text;
begin
 if not app.authorized_actor_context_valid(null,null,null) then raise exception 'typed booking forbidden' using errcode='42501';end if;
 actor:=current_setting('app.current_profile_id')::uuid;dataset:=current_setting('app.current_run_id')::uuid;action:=payload->>'action';
 if command_id is null or jsonb_typeof(payload) is distinct from 'object' or action not in ('create','override') or jsonb_typeof(payload->'durationMinutes') is distinct from 'number' or (payload->>'durationMinutes')!~'^[0-9]{2,4}$' then raise exception 'typed booking invalid' using errcode='22023';end if;
 if payload ? 'outsideHoursConfirmed' and (action<>'override' or jsonb_typeof(payload->'outsideHoursConfirmed')<>'boolean') then raise exception 'typed booking invalid confirmation' using errcode='22023';end if;
 flags:=app.availability_enter()||jsonb_build_object('coach_connection_management',coalesce(current_setting('app.coach_connection_management',true),''));
 perform set_config('app.coach_connection_management','on',true);
 perform pg_advisory_xact_lock(hashtextextended(concat(dataset::text,':',actor::text),0));
 select * into prior from app.session_booking_commands c where c.run_id=dataset and c.actor_profile_id=actor and c.command_id=coach_session_booking.command_id;
 if found then if prior.payload<>payload then raise exception 'typed booking altered retry' using errcode='P0001';end if;perform app.availability_leave(flags);return prior.result;end if;
 select * into t from app.coach_session_types where id=(payload->>'typeId')::uuid and run_id=dataset and coach_profile_id=actor;
 if t.id is null then raise exception 'typed booking forbidden' using errcode='42501';end if;
 if action='create' then
   athlete:=(payload->>'athleteId')::uuid;
   if payload ? 'externalClientId' then
     if athlete is not null or payload-array['action','externalClientId','typeId','typeRevision','locationId','startsAt','durationMinutes']<>'{}'::jsonb
       or not exists(select 1 from app.coach_external_clients e where e.id=(payload->>'externalClientId')::uuid and e.run_id=dataset and e.coach_profile_id=actor and e.linked_profile_id is null)
       then raise exception 'external client forbidden' using errcode='42501';end if;
     if (select count(*) from app.coach_private_bookings where external_client_id=(payload->>'externalClientId')::uuid)>=500 then raise exception 'external client session limit' using errcode='P0001';end if;
   elsif not exists(select 1 from app.coach_athlete_connection_pairs p join app.coach_athlete_connection_attempts a on a.pair_id=p.id where p.run_id=dataset and p.coach_profile_id=actor and p.athlete_profile_id=athlete and a.status='accepted') then raise exception 'typed booking requires connected athlete' using errcode='42501';end if;
 else
   select * into b from app.coach_private_bookings where id=(payload->>'bookingId')::uuid and run_id=dataset and coach_profile_id=actor and credit_projection_id is null for update;
   if not found then raise exception 'typed booking forbidden' using errcode='42501';end if;
   if b.status<>'confirmed' or b.scheduled_start_at<=clock_timestamp() or b.schedule_revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'typed booking stale or elapsed' using errcode='P0001';end if;
   athlete:=b.client_profile_id;select * into strict old_slot from app.coach_availability_slots where id=b.slot_id for update;
 end if;
 if action='create' then
   -- This is both the immutable retry result and the narrow in-flight authority
   -- used by occurrence checks. Rejections roll back the intent with the slot.
   created_id:=gen_random_uuid();
   answer:=jsonb_build_object('bookingId',created_id,'revision',0,'createTransaction',pg_current_xact_id()::text);
   insert into app.session_booking_commands values(dataset,actor,command_id,payload,answer);
   intent_saved:=true;
 end if;
 if action='override' then
   if payload->'outsideHoursConfirmed'='true'::jsonb then
     -- This private exact intent is visible to nested occurrence validation only
     -- within this transaction. Any later failure rolls it back with the save.
     answer:=jsonb_build_object('bookingId',b.id,'revision',b.schedule_revision+1);
     insert into app.session_booking_commands values(dataset,actor,command_id,payload,answer);
     intent_saved:=true;
   elsif app.typed_session_fit_checks(dataset,actor,t.id,(payload->>'typeRevision')::integer,(payload->>'locationId')::uuid,(payload->>'startsAt')::timestamptz,(payload->>'startsAt')::timestamptz+make_interval(mins=>(payload->>'durationMinutes')::integer),b.id,false)
     and not app.typed_session_fit_checks(dataset,actor,t.id,(payload->>'typeRevision')::integer,(payload->>'locationId')::uuid,(payload->>'startsAt')::timestamptz,(payload->>'startsAt')::timestamptz+make_interval(mins=>(payload->>'durationMinutes')::integer),b.id,true)
     then raise exception 'typed booking outside working hours' using errcode='P0001';
   end if;
 end if;
 target_slot:=app.typed_session_slot(t.id,(payload->>'typeRevision')::integer,(payload->>'locationId')::uuid,(payload->>'startsAt')::timestamptz,(payload->>'durationMinutes')::integer,b.id);
 select * into strict s from app.coach_availability_slots where id=target_slot;
 update app.coach_availability_slots x set status='withdrawn',closure_reason='policy',closed_policy_revision=coalesce(x.policy_revision,0) where x.run_id=dataset and x.profile_id=actor and x.id<>s.id and x.status='open' and tstzrange(x.starts_at,x.ends_at,'[)')&&tstzrange(s.starts_at,s.ends_at,'[)');
 if action='create' then
   insert into app.coach_private_bookings(id,run_id,slot_id,coach_profile_id,client_profile_id,external_client_id,status,scheduled_start_at,scheduled_end_at,early_return_until,hold_expires_at)
   values(created_id,dataset,s.id,actor,athlete,(payload->>'externalClientId')::uuid,'confirmed',s.starts_at,s.ends_at,s.starts_at,s.starts_at) returning id into created_id;
 else
   update app.coach_availability_slots set status='withdrawn',closure_reason='policy',closed_policy_revision=coalesce(old_slot.policy_revision,0) where id=old_slot.id;
   update app.coach_private_bookings set slot_id=s.id,scheduled_start_at=s.starts_at,scheduled_end_at=s.ends_at,early_return_until=s.starts_at,hold_expires_at=s.starts_at,schedule_revision=schedule_revision+1 where id=b.id;
   insert into app.session_booking_changes values(b.id,b.schedule_revision+1,actor,jsonb_build_object('booking',to_jsonb(b),'occurrence',to_jsonb(old_slot)),jsonb_build_object('startsAt',s.starts_at,'endsAt',s.ends_at,'venue',s.training_location_name,'sessionType',s.session_type_snapshot,'outsideHoursConfirmed',coalesce(payload->'outsideHoursConfirmed','false'::jsonb)),clock_timestamp());
   created_id:=b.id;
 end if;
 update app.coach_availability_slots set status='booked' where id=s.id;
 perform set_config('app.coach_booking_request_management','on',true);
 update app.coach_booking_requests set status='not-selected',decided_at=clock_timestamp(),decided_by_profile_id=actor where slot_id=s.id and status='pending';
 answer:=jsonb_build_object('bookingId',created_id,'revision',case when action='create' then 0 else b.schedule_revision+1 end);
 if action='create' then
   -- Finalize the retry result before any successful return. The transient
   -- transaction marker never survives a committed operation or reaches the API.
   update app.session_booking_commands c set result=answer
     where c.run_id=dataset and c.actor_profile_id=actor and c.command_id=coach_session_booking.command_id;
 elsif not intent_saved then insert into app.session_booking_commands values(dataset,actor,command_id,payload,answer);end if;
 perform app.availability_leave(flags);return answer;
exception when others then perform app.availability_leave(flags);raise;end $_$;

CREATE OR REPLACE FUNCTION app.review_owned_booking_change(payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET jit TO 'off'
    AS $_$
declare flags jsonb;actor uuid;dataset uuid;b app.coach_private_bookings;t app.coach_session_types;finish timestamptz;outside boolean;
begin
 if not app.authorized_actor_context_valid(null,null,null) then raise exception 'typed booking forbidden' using errcode='42501';end if;
 if jsonb_typeof(payload) is distinct from 'object' or payload->>'action' is distinct from 'override'
   or payload-array['action','bookingId','expectedRevision','typeId','typeRevision','locationId','startsAt','durationMinutes','outsideHoursConfirmed']<>'{}'::jsonb
   or jsonb_typeof(payload->'durationMinutes') is distinct from 'number' or (payload->>'durationMinutes')!~'^[0-9]{2,4}$'
   then raise exception 'typed booking invalid review' using errcode='22023';end if;
 actor:=current_setting('app.current_profile_id')::uuid;dataset:=current_setting('app.current_run_id')::uuid;flags:=app.availability_enter();
 select * into b from app.coach_private_bookings where id=(payload->>'bookingId')::uuid and run_id=dataset and coach_profile_id=actor and credit_projection_id is null;
 if not found then raise exception 'typed booking forbidden' using errcode='42501';end if;
 if b.status<>'confirmed' or b.scheduled_start_at<=clock_timestamp() or b.schedule_revision is distinct from(payload->>'expectedRevision')::integer then raise exception 'typed booking stale or elapsed' using errcode='P0001';end if;
 select * into t from app.coach_session_types where id=(payload->>'typeId')::uuid and run_id=dataset and coach_profile_id=actor;
 if not found then raise exception 'typed booking forbidden' using errcode='42501';end if;
 finish:=(payload->>'startsAt')::timestamptz+make_interval(mins=>(payload->>'durationMinutes')::integer);
 if not app.typed_session_fit_checks(dataset,actor,t.id,(payload->>'typeRevision')::integer,(payload->>'locationId')::uuid,(payload->>'startsAt')::timestamptz,finish,b.id,false) then raise exception 'typed booking time changed' using errcode='P0001';end if;
 outside:=not app.typed_session_fit_checks(dataset,actor,t.id,(payload->>'typeRevision')::integer,(payload->>'locationId')::uuid,(payload->>'startsAt')::timestamptz,finish,b.id,true);
 perform app.availability_leave(flags);return jsonb_build_object('outsideWorkingHours',outside);
exception when others then perform app.availability_leave(flags);raise;end $_$;

CREATE OR REPLACE FUNCTION app.cancel_direct_private_booking(requested_booking_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare flags jsonb; b app.coach_private_bookings; s app.coach_availability_slots; actor uuid; at_time timestamptz; reopen boolean;
begin
  if not app.authorized_actor_context_valid(null,null,null) then raise exception 'direct coach booking cancellation is invalid' using errcode='P0001'; end if;
  flags:=app.availability_enter(); actor:=current_setting('app.current_profile_id',true)::uuid;
  select * into b from app.coach_private_bookings where id=requested_booking_id and run_id=current_setting('app.current_run_id',true)::uuid
    and credit_projection_id is null and actor in (client_profile_id,coach_profile_id);
  if not found then raise exception 'direct coach booking cancellation is unauthorized' using errcode='P0001'; end if;
  perform app.group_schedule_lock(b.run_id,b.coach_profile_id);
  select * into b from app.coach_private_bookings where id=b.id for update;
  at_time:=clock_timestamp();
  if b.status='cancelled' then perform app.availability_leave(flags); return b.id; end if;
  if b.status<>'confirmed' or b.scheduled_start_at<=at_time then raise exception 'direct coach booking cannot be cancelled' using errcode='P0001'; end if;
  select * into s from app.coach_availability_slots where id=b.slot_id for update;
  update app.coach_private_bookings set status='cancelled',cancelled_at=at_time,cancelled_by_profile_id=actor where id=b.id;
  reopen:=app.private_booking_slot_in_horizon(s,clock_timestamp()) and app.availability_slot_matches_policy(s)
    and app.group_coach_enabled(b.run_id,b.coach_profile_id,true) and not app.group_time_reserved(b.run_id,b.coach_profile_id,s.starts_at,s.ends_at);
  update app.coach_availability_slots set status=case when reopen then 'open' else 'withdrawn' end,
    closure_reason=case when reopen then null else 'policy' end,closed_policy_revision=case when reopen then null else coalesce(s.policy_revision,0) end
    where id=s.id and status='booked';
  perform app.synchronize_coach_availability_occurrences(b.run_id,b.coach_profile_id);
  perform app.availability_leave(flags); return b.id;
exception when others then perform app.availability_leave(flags); raise;
end $$;

CREATE OR REPLACE FUNCTION app.guard_effective_availability_request() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare flags jsonb; s app.coach_availability_slots; begin
  if new.status<>'pending' or (tg_op='UPDATE' and old.status='pending') then return new; end if;
  flags:=app.availability_enter();
  select * into s from app.coach_availability_slots where run_id=new.run_id and id=new.slot_id;
  if s.id is null or s.status<>'open' or not app.private_booking_slot_in_horizon(s,clock_timestamp())
    or (extract(epoch from new.scheduled_end_at - new.scheduled_start_at) / 60 not in (60,75,90)
      and (s.private_session_settings_snapshot->>'startsAt' is null
        or (new.scheduled_start_at,new.scheduled_end_at) is distinct from (s.starts_at,s.ends_at)))
    or not app.availability_slot_matches_policy(s) or not app.group_coach_enabled(s.run_id,s.profile_id,true)
    or app.group_time_reserved(s.run_id,s.profile_id,s.starts_at,s.ends_at) then
    raise exception 'coach availability request conflicts with effective hours' using errcode='P0001'; end if;
  perform app.availability_leave(flags); return new;
exception when others then perform app.availability_leave(flags); raise;
end $$;

CREATE OR REPLACE FUNCTION app.create_coach_booking_request_before_effective(requested_slot_id uuid) RETURNS TABLE(request_id uuid, request_status text, booking_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  profile_id_text text;
  run_id_text text;
  initial_slot app.coach_availability_slots%rowtype;
  selected_slot app.coach_availability_slots%rowtype;
  selected_coach app.coach_profiles%rowtype;
  selected_request app.coach_booking_requests%rowtype;
  created_request_id uuid;
  request_time timestamptz;
begin
  if not app.authorized_actor_context_valid(null, null, null)
    or requested_slot_id is null
  then
    raise exception using
      errcode = 'P0001',
      message = 'coach booking request creation is invalid';
  end if;

  profile_id_text := pg_catalog.current_setting(
    'app.current_profile_id',
    true
  );
  run_id_text := pg_catalog.current_setting('app.current_run_id', true);
  -- Cursor timestamps cross the JavaScript boundary, whose Date precision is
  -- milliseconds. Persist at that same precision so a keyset cursor cannot
  -- round past rows created within the same millisecond.
  request_time := pg_catalog.date_trunc(
    'milliseconds',
    pg_catalog.statement_timestamp()
  );
  perform pg_catalog.set_config('app.coach_profile_management', 'on', true);
  perform pg_catalog.set_config(
    'app.coach_availability_management',
    'on',
    true
  );
  perform pg_catalog.set_config(
    'app.coach_booking_request_management',
    'on',
    true
  );

  select slot.*
  into initial_slot
  from app.coach_availability_slots as slot
  where slot.run_id = run_id_text::uuid
    and slot.id = requested_slot_id;

  if initial_slot.id is null then
    raise exception using
      errcode = 'P0001',
      message = 'coach booking request occurrence is unavailable';
  end if;

  select coach.*
  into selected_coach
  from app.coach_profiles as coach
  where coach.run_id = initial_slot.run_id
    and coach.profile_id = initial_slot.profile_id
  for share;

  select slot.*
  into selected_slot
  from app.coach_availability_slots as slot
  where slot.run_id = initial_slot.run_id
    and slot.id = initial_slot.id
  for update;

  update app.coach_booking_requests as request
  set
    status = 'expired',
    decided_at = request_time
  where request.run_id = selected_slot.run_id
    and request.slot_id = selected_slot.id
    and request.client_profile_id = profile_id_text::uuid
    and request.status = 'pending'
    and request.decision_deadline_at <= request_time;

  select request.*
  into selected_request
  from app.coach_booking_requests as request
  where request.run_id = selected_slot.run_id
    and request.slot_id = selected_slot.id
    and request.client_profile_id = profile_id_text::uuid
    and request.status = 'pending'
  for update;

  if selected_request.id is not null then
    perform pg_catalog.set_config(
      'app.coach_booking_request_management',
      'off',
      true
    );
    perform pg_catalog.set_config(
      'app.coach_availability_management',
      'off',
      true
    );
    perform pg_catalog.set_config('app.coach_profile_management', 'off', true);
    return query select
      selected_request.id,
      selected_request.status,
      selected_request.accepted_booking_id;
    return;
  end if;

  if selected_coach.profile_id is null
    or selected_coach.profile_id = profile_id_text::uuid
    or selected_coach.visibility <> 'visible'
    or selected_coach.location_confirmed_at is null
    or app.coach_trust_kind(
      selected_coach.profile_id,
      selected_coach.is_demo
    ) is null
    or app.private_booking_slot_request_eligibility(selected_slot) <> 'requestable'
  then
    raise exception using
      errcode = 'P0001',
      message = 'coach booking request occurrence is unavailable';
  end if;

  created_request_id := gen_random_uuid();
  insert into app.coach_booking_requests (
    id,
    run_id,
    slot_id,
    coach_profile_id,
    client_profile_id,
    status,
    scheduled_start_at,
    scheduled_end_at,
    coach_timezone,
    coach_training_location_id,
    training_location_name,
    location_kind,
    gym_name,
    public_location_label,
    decision_deadline_at,
    created_at,
    updated_at
  ) values (
    created_request_id,
    selected_slot.run_id,
    selected_slot.id,
    selected_slot.profile_id,
    profile_id_text::uuid,
    'pending',
    selected_slot.starts_at,
    selected_slot.ends_at,
    selected_slot.coach_timezone,
    selected_slot.coach_training_location_id,
    coalesce(
      selected_slot.training_location_name,
      selected_slot.gym_name,
      selected_slot.public_location_label
    ),
    selected_slot.location_kind,
    selected_slot.gym_name,
    selected_slot.public_location_label,
    least(request_time + interval '12 hours', selected_slot.starts_at),
    request_time,
    request_time
  );

  perform pg_catalog.set_config(
    'app.coach_booking_request_management',
    'off',
    true
  );
  perform pg_catalog.set_config(
    'app.coach_availability_management',
    'off',
    true
  );
  perform pg_catalog.set_config('app.coach_profile_management', 'off', true);
  return query select created_request_id, 'pending'::text, null::uuid;
exception
  when others then
    perform pg_catalog.set_config(
      'app.coach_booking_request_management',
      'off',
      true
    );
    perform pg_catalog.set_config(
      'app.coach_availability_management',
      'off',
      true
    );
    perform pg_catalog.set_config('app.coach_profile_management', 'off', true);
    raise;
end;
$$;

CREATE OR REPLACE FUNCTION app.current_coach_booking_request_eligibility_before_effective(requested_slot_id uuid) RETURNS TABLE(slot_id uuid, eligibility text, database_time timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  profile_id_text text;
  run_id_text text;
  selected_slot app.coach_availability_slots%rowtype;
begin
  if not app.authorized_actor_context_valid(null, null, null)
    or requested_slot_id is null
  then
    raise exception using
      errcode = 'P0001',
      message = 'coach booking request eligibility is invalid';
  end if;

  profile_id_text := pg_catalog.current_setting(
    'app.current_profile_id',
    true
  );
  run_id_text := pg_catalog.current_setting('app.current_run_id', true);
  perform pg_catalog.set_config('app.coach_profile_management', 'on', true);
  perform pg_catalog.set_config(
    'app.coach_availability_management',
    'on',
    true
  );

  select slot.*
  into selected_slot
  from app.coach_availability_slots as slot
  join app.coach_profiles as coach
    on coach.run_id = slot.run_id
    and coach.profile_id = slot.profile_id
  where slot.id = requested_slot_id
    and slot.run_id = run_id_text::uuid
    and slot.profile_id <> profile_id_text::uuid
    and coach.visibility = 'visible'
    and coach.location_confirmed_at is not null
    and app.coach_trust_kind(coach.profile_id, coach.is_demo) is not null;

  perform pg_catalog.set_config(
    'app.coach_availability_management',
    'off',
    true
  );
  perform pg_catalog.set_config('app.coach_profile_management', 'off', true);

  if selected_slot.id is null then
    return query select
      requested_slot_id,
      'unavailable'::text,
      pg_catalog.statement_timestamp();
    return;
  end if;

  return query select
    selected_slot.id,
    app.private_booking_slot_request_eligibility(selected_slot),
    pg_catalog.statement_timestamp();
exception
  when others then
    perform pg_catalog.set_config(
      'app.coach_availability_management',
      'off',
      true
    );
    perform pg_catalog.set_config(
      'app.coach_profile_management',
      'off',
      true
    );
    raise;
end;
$$;
