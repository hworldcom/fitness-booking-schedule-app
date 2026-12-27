-- Save weekly hours and date overrides as one owner-scoped availability change.
CREATE OR REPLACE FUNCTION app.save_owned_effective_coach_availability(command jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare flags jsonb;
  dataset uuid; coach uuid; op uuid; revision_value integer; receipt app.coach_availability_operations; d jsonb; dates_value date[]:=array[]::date[];
  writes_week boolean; writes_dates boolean;
  hours_value jsonb; warnings jsonb; result jsonb; before_count integer; after_count integer; first_date date; day_value date;
begin
  if not app.authorized_actor_context_valid(null,null,null) then raise exception 'coach availability actor is invalid' using errcode='P0001'; end if;
  if jsonb_typeof(command) is distinct from 'object' or coalesce(command->>'kind','') not in ('weekly','dates','combined')
    or (command-array['kind','operationId','expectedRevision','hours','dates'])<>'{}'::jsonb
    or jsonb_typeof(command->'operationId') is distinct from 'string'
    or jsonb_typeof(command->'expectedRevision') is distinct from 'number' or (command->>'expectedRevision')!~'^[0-9]{1,9}$' then
    raise exception 'coach availability command is invalid' using errcode='P0001'; end if;
  dataset:=current_setting('app.current_run_id',true)::uuid; coach:=current_setting('app.current_profile_id',true)::uuid; op:=(command->>'operationId')::uuid;
  perform pg_advisory_xact_lock(hashtextextended(concat(dataset::text,':',coach::text),0)); flags:=app.availability_enter();
  if not app.authorized_actor_context_valid(coach,dataset,null) or not app.group_coach_enabled(dataset,coach,false) or not exists(select 1 from app.coach_profiles where run_id=dataset and profile_id=coach and timezone='Europe/Berlin') then raise exception 'coach availability owner is unavailable' using errcode='P0001'; end if;
  select * into receipt from app.coach_availability_operations where run_id=dataset and profile_id=coach and operation_id=op;
  select coalesce((select revision from app.coach_availability_policies where run_id=dataset and profile_id=coach),0) into revision_value;
  if receipt.operation_id is not null then
    result:=case when receipt.input=command then receipt.result else jsonb_build_object('outcome','conflict','reason','operation-changed','revision',revision_value) end;
    perform app.availability_leave(flags); return result;
  end if;
  if revision_value<>(command->>'expectedRevision')::integer then
    perform app.availability_leave(flags); return jsonb_build_object('outcome','conflict','reason','revision-changed','revision',revision_value);
  end if;
  first_date:=(clock_timestamp() at time zone 'Europe/Berlin')::date;
  writes_week:=command->>'kind' in ('weekly','combined');
  writes_dates:=command->>'kind' in ('dates','combined');
  if (not writes_week and command ? 'hours') or (not writes_dates and command ? 'dates') then
    raise exception 'coach availability command is invalid' using errcode='P0001';
  end if;
  if writes_week then
    hours_value:=command->'hours';
    perform app.availability_validate_hours(dataset,coach,hours_value,true);
  end if;
  if writes_dates then
    if jsonb_typeof(command->'dates') is distinct from 'array' or jsonb_array_length(command->'dates') not between 1 and 31 then
      raise exception 'coach availability date batch is invalid' using errcode='P0001'; end if;
    for d in select * from jsonb_array_elements(command->'dates') loop
      if jsonb_typeof(d) is distinct from 'object' or (d-array['date','mode','hours'])<>'{}'::jsonb
        or jsonb_typeof(d->'date') is distinct from 'string' or (d->>'date')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or coalesce(d->>'mode','') not in ('custom','unavailable','weekly') then
        raise exception 'coach availability date is invalid' using errcode='P0001'; end if;
      day_value:=(d->>'date')::date;
      if day_value<first_date or day_value=any(dates_value) then raise exception 'coach availability date is past or duplicated' using errcode='P0001'; end if;
      dates_value:=array_append(dates_value,day_value);
      perform app.availability_validate_hours(dataset,coach,d->'hours',false,day_value);
      if (d->>'mode'='custom' and jsonb_array_length(d->'hours')=0) or (d->>'mode'<>'custom' and d->'hours'<>'[]'::jsonb) then
        raise exception 'coach availability date hours are invalid' using errcode='P0001'; end if;
    end loop;
  end if;
  if writes_week then
    -- Include explicit overrides outside the weekly warning horizon.
    select array_agg(distinct affected.day) into dates_value
    from (
      select unnest(dates_value) as day
      union all
      select first_date+n from generate_series(0,29) n
    ) affected;
  end if;
  -- Validate the entire draft before its first write. All closure/card changes
  -- below share this transaction and the coach guard.
  revision_value:=revision_value+1;
  insert into app.coach_availability_policies(run_id,profile_id,revision,weekly_revision,batch_transaction)
    values(dataset,coach,revision_value,case when writes_week then revision_value else 0 end,pg_current_xact_id())
    on conflict(run_id,profile_id) do update set revision=revision_value,batch_transaction=pg_current_xact_id(),
      weekly_revision=case when writes_week then revision_value else app.coach_availability_policies.weekly_revision end;
  if writes_week then
    update app.coach_availability_rules r set status='removed',removed_at=clock_timestamp()
      where r.run_id=dataset and r.profile_id=coach and r.status='active' and not exists(
        select 1 from jsonb_array_elements(hours_value) h where (h->>'isoWeekday')::smallint=r.iso_weekday
          and (h->>'localStartTime')::time=r.local_start_time and (h->>'locationId')::uuid=r.coach_training_location_id);
    insert into app.coach_availability_rules(run_id,profile_id,coach_training_location_id,iso_weekday,local_start_time,coach_timezone)
      select dataset,coach,(h->>'locationId')::uuid,(h->>'isoWeekday')::smallint,(h->>'localStartTime')::time,'Europe/Berlin'
      from jsonb_array_elements(hours_value) h where not exists(select 1 from app.coach_availability_rules r
        where r.run_id=dataset and r.profile_id=coach and r.status='active' and r.iso_weekday=(h->>'isoWeekday')::smallint and r.local_start_time=(h->>'localStartTime')::time);
  end if;
  if writes_dates then
    for d in select * from jsonb_array_elements(command->'dates') loop
      insert into app.coach_availability_date_overrides(run_id,profile_id,local_date,mode,hours,revision)
        values(dataset,coach,(d->>'date')::date,d->>'mode',d->'hours',revision_value)
        on conflict(run_id,profile_id,local_date) do update set mode=excluded.mode,hours=excluded.hours,revision=excluded.revision;
    end loop;
  end if;
  -- Reconcile once, against both parts of the final policy.
  select count(*) into before_count from app.coach_booking_requests where run_id=dataset and coach_profile_id=coach and status='pending';
  perform app.synchronize_coach_availability_occurrences(dataset,coach);
  select count(*) into after_count from app.coach_booking_requests where run_id=dataset and coach_profile_id=coach and status='pending';
  select coalesce(jsonb_agg(item order by item->>'startsAt',item->>'id'),'[]'::jsonb) into warnings from (
    select jsonb_build_object('kind','private','id',b.id,'startsAt',b.scheduled_start_at,'endsAt',b.scheduled_end_at,'venue',coalesce(s.training_location_name,s.gym_name,s.public_location_label)) item
      from app.coach_private_bookings b join app.coach_availability_slots s on s.id=b.slot_id
      where b.run_id=dataset and b.coach_profile_id=coach and b.status='confirmed' and b.scheduled_start_at>clock_timestamp()
        and (b.scheduled_start_at at time zone 'Europe/Berlin')::date=any(dates_value)
    union all
    select jsonb_build_object('kind','group','id',g.id,'startsAt',g.starts_at,'endsAt',g.ends_at,'venue',g.venue_snapshot->>'name')
      from app.coach_group_sessions g where g.run_id=dataset and g.coach_profile_id=coach and g.starts_at>clock_timestamp()
        and (g.status='confirmed' or (g.status='open' and g.decision_deadline_at>clock_timestamp()))
        and (g.starts_at at time zone 'Europe/Berlin')::date=any(dates_value)
  ) retained;
  result:=jsonb_build_object('outcome','saved','revision',revision_value,'closedRequestCount',before_count-after_count,'retainedSessions',warnings);
  update app.coach_availability_policies set batch_transaction=null where run_id=dataset and profile_id=coach;
  insert into app.coach_availability_operations values(dataset,coach,op,command,result);
  perform app.availability_leave(flags); return result;
exception when others then
  perform app.availability_leave(flags); raise;
end $_$;

comment on function app.save_owned_effective_coach_availability(jsonb) is
  'Owner-only atomic weekly, up-to-31-date or combined replacement with one revision, exact retry receipt, retained-session warnings and request-card closure.';
