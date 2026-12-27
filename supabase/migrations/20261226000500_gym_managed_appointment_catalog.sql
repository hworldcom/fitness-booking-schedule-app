-- MOV-498: gym-owned Personal Training terms and the gym's own availability.
create table app.gym_managed_appointments (
  id uuid primary key,
  gym_id uuid not null,
  run_id uuid not null,
  member_id uuid not null,
  coach_profile_id uuid not null,
  name text not null check (char_length(btrim(name)) between 2 and 80 and name !~ '[[:cntrl:]]'),
  description text not null check (char_length(description) <= 1000),
  duration_minutes integer not null check (duration_minutes between 15 and 180 and duration_minutes % 15 = 0),
  amount_cents integer not null check (amount_cents >= 0),
  weekly_windows jsonb not null,
  date_overrides jsonb not null,
  published boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  unique (gym_id, id),
  foreign key (gym_id, run_id)
    references app.gym_community_applications(id, run_id) on delete restrict,
  foreign key (gym_id, member_id)
    references app.gym_team_members(gym_id, id) on delete restrict,
  foreign key (run_id, coach_profile_id)
    references app.demo_run_participants(run_id, profile_id) on delete restrict
);

alter table app.gym_managed_appointments owner to app_owner;
alter table app.gym_managed_appointments enable row level security;
alter table app.gym_managed_appointments force row level security;
revoke all on app.gym_managed_appointments from public, anon, authenticated, service_role, app_runtime;
create policy internal on app.gym_managed_appointments
  to app_owner using (true) with check (true);

-- Each weekly window has an ISO weekday. An override has only minute ranges.
create function app.valid_gym_appointment_windows(windows jsonb, weekly boolean)
returns boolean
language plpgsql immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(windows) is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(windows) > (case when weekly then 56 else 8 end) then
    return false;
  end if;
  if exists (
    select 1 from jsonb_array_elements(windows) as item(v)
    where jsonb_typeof(v) is distinct from 'object'
      or jsonb_typeof(v->'startMinute') is distinct from 'number'
      or jsonb_typeof(v->'endMinute') is distinct from 'number'
      or (weekly and jsonb_typeof(v->'weekday') is distinct from 'number')
      or (not weekly and v ? 'weekday')
  ) then
    return false;
  end if;
  return not exists (
    select 1
    from (
      select w.*,
        lag("endMinute") over (partition by weekday order by "startMinute", "endMinute") as preceding_end,
        count(*) over (partition by weekday) as day_count
      from jsonb_to_recordset(windows) as w(weekday numeric, "startMinute" numeric, "endMinute" numeric)
    ) as ranges
    where (weekly and (weekday <> trunc(weekday) or weekday not between 1 and 7))
      or day_count > 8
      or "startMinute" < 0
      or "endMinute" > 1440
      or "endMinute" <= "startMinute"
      or mod("startMinute", 15) <> 0
      or mod("endMinute", 15) <> 0
      or preceding_end > "startMinute"
  );
end
$$;

create function app.valid_gym_appointment_overrides(overrides jsonb)
returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
  entry jsonb;
  override_date text;
  prior_date text[] := array[]::text[];
begin
  if jsonb_typeof(overrides) is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(overrides) > 366 then
    return false;
  end if;
  for entry in select value from jsonb_array_elements(overrides) loop
    override_date := entry->>'date';
    if jsonb_typeof(entry) is distinct from 'object'
      or override_date is null or override_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or override_date = any(prior_date)
      or not app.valid_gym_appointment_windows(entry->'windows', false) then
      return false;
    end if;
    if override_date::date not between date '2000-01-01' and date '9999-12-31' then
      return false;
    end if;
    prior_date := array_append(prior_date, override_date);
  end loop;
  return true;
exception
  when datetime_field_overflow or invalid_datetime_format then return false;
end
$$;

alter table app.gym_managed_appointments
  add constraint gym_managed_appointment_weekly_windows_check
    check (app.valid_gym_appointment_windows(weekly_windows, true)),
  add constraint gym_managed_appointment_overrides_check
    check (app.valid_gym_appointment_overrides(date_overrides));

-- Internal lookup only. A replacement link on the same roster row does not
-- make the old appointment assignable to the replacement person.
create function app.gym_appointment_coach(gym uuid, dataset uuid, member uuid)
returns uuid
language sql stable
set search_path = ''
as $$
  select linked_profile_id from app.gym_team_members
  where gym_id = gym and run_id = dataset and id = member
    and app.staff_account_active(linked_profile_id, dataset)
$$;

create function app.current_owned_gym_managed_appointments(requested_gym uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  gym app.gym_community_applications;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'gym workspace unavailable' using errcode = '42501';
  end if;
  select * into gym from app.gym_community_applications g
    where g.id = requested_gym and g.status = 'approved'
      and g.run_id = current_setting('app.current_run_id')::uuid
      and g.profile_id = current_setting('app.current_profile_id')::uuid
      and app.staff_account_active(g.profile_id, g.run_id);
  if not found then
    return null;
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id,
      'name', a.name,
      'description', a.description,
      'durationMinutes', a.duration_minutes,
      'amountCents', a.amount_cents,
      'memberId', a.member_id,
      'coachName', m.name,
      'assignmentActive', a.coach_profile_id is not distinct from
        app.gym_appointment_coach(gym.id, gym.run_id, a.member_id),
      'weeklyWindows', a.weekly_windows,
      'dateOverrides', a.date_overrides,
      'published', a.published,
      'revision', a.revision
    ) order by lower(a.name), a.id), '[]'::jsonb)
    from app.gym_managed_appointments a
    join app.gym_team_members m on m.gym_id = a.gym_id and m.id = a.member_id
    where a.gym_id = gym.id and a.run_id = gym.run_id
  );
end
$$;

create function app.save_owned_gym_managed_appointment(
  requested_gym uuid, command_id uuid, payload jsonb
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  gym app.gym_community_applications;
  digest bytea;
  prior bytea;
  appointment_id uuid;
  expected_revision integer;
  assigned_member uuid;
  assigned_profile uuid;
  desired_weekly jsonb;
  desired_overrides jsonb;
  publish boolean;
begin
  if not app.authorized_actor_context_valid(null, null, null) then
    raise exception 'gym workspace unavailable' using errcode = '42501';
  end if;
  if command_id is null or jsonb_typeof(payload) is distinct from 'object'
    or length(payload::text) > 131072 then
    raise exception 'invalid gym appointment command' using errcode = '22023';
  end if;
  -- Team edits use the same gym lock, so the roster cannot change between
  -- checking the assignment and saving it.
  select * into gym from app.gym_community_applications g
    where g.id = requested_gym and g.status = 'approved'
      and g.run_id = current_setting('app.current_run_id')::uuid
      and g.profile_id = current_setting('app.current_profile_id')::uuid
      and app.staff_account_active(g.profile_id, g.run_id)
    for update;
  if not found then
    raise exception 'gym workspace unavailable' using errcode = '42501';
  end if;

  digest := sha256(convert_to('gym-managed-appointment:' || payload::text, 'UTF8'));
  select c.payload_digest into prior from app.gym_workspace_commands c
    where c.gym_id = gym.id and c.command_id = save_owned_gym_managed_appointment.command_id;
  if found then
    if prior <> digest then
      raise exception 'gym appointment command changed' using errcode = '40001';
    end if;
    return;
  end if;

  appointment_id := (payload->>'id')::uuid;
  expected_revision := (payload->>'revision')::integer;
  if appointment_id is null or expected_revision is null or expected_revision < 0 then
    raise exception 'invalid gym appointment' using errcode = '22023';
  end if;
  case payload->>'action'
    when 'hide' then
      update app.gym_managed_appointments a set published = false, revision = revision + 1
        where a.id = appointment_id and a.gym_id = gym.id and a.revision = expected_revision;
      if not found then
        raise exception 'gym appointment changed' using errcode = '40001';
      end if;
    when 'save' then
      assigned_member := (payload->>'memberId')::uuid;
      assigned_profile := app.gym_appointment_coach(gym.id, gym.run_id, assigned_member);
      if assigned_profile is null then
        raise exception 'choose an active linked coach from this gym' using errcode = '22023';
      end if;
      desired_weekly := payload->'weeklyWindows';
      desired_overrides := payload->'dateOverrides';
      publish := (payload->>'published')::boolean;
      if publish and (
        not gym.published or
        (desired_weekly = '[]'::jsonb and not exists (
          select 1 from jsonb_array_elements(desired_overrides) as override(value)
          where value->'windows' <> '[]'::jsonb
            and value->>'date' >= ((statement_timestamp() at time zone 'Europe/Berlin')::date)::text
        ))
      ) then
        raise exception 'publish the gym and add appointment availability first' using errcode = '22023';
      end if;

      if expected_revision = 0 then
        if (select count(*) from app.gym_managed_appointments a where a.gym_id = gym.id) >= 30 then
          raise exception 'gym appointment limit reached' using errcode = '22023';
        end if;
        insert into app.gym_managed_appointments (
          id, gym_id, run_id, member_id, coach_profile_id, name, description,
          duration_minutes, amount_cents, weekly_windows, date_overrides, published
        ) values (
          appointment_id, gym.id, gym.run_id, assigned_member, assigned_profile,
          btrim(payload->>'name'), payload->>'description', (payload->>'durationMinutes')::integer,
          (payload->>'amountCents')::integer, desired_weekly, desired_overrides, publish
        );
      else
        update app.gym_managed_appointments a set
          member_id = assigned_member,
          coach_profile_id = assigned_profile,
          name = btrim(payload->>'name'),
          description = payload->>'description',
          duration_minutes = (payload->>'durationMinutes')::integer,
          amount_cents = (payload->>'amountCents')::integer,
          weekly_windows = desired_weekly,
          date_overrides = desired_overrides,
          published = publish,
          revision = a.revision + 1
        where a.id = appointment_id and a.gym_id = gym.id and a.revision = expected_revision;
        if not found then
          raise exception 'gym appointment changed' using errcode = '40001';
        end if;
      end if;
    else
      raise exception 'invalid gym appointment command' using errcode = '22023';
  end case;
  insert into app.gym_workspace_commands
    values (gym.id, command_id, digest);
end
$$;

alter function app.valid_gym_appointment_windows(jsonb, boolean) owner to app_owner;
alter function app.valid_gym_appointment_overrides(jsonb) owner to app_owner;
alter function app.gym_appointment_coach(uuid, uuid, uuid) owner to app_owner;
alter function app.current_owned_gym_managed_appointments(uuid) owner to app_owner;
alter function app.save_owned_gym_managed_appointment(uuid, uuid, jsonb) owner to app_owner;
revoke all on function app.valid_gym_appointment_windows(jsonb, boolean),
  app.valid_gym_appointment_overrides(jsonb), app.gym_appointment_coach(uuid, uuid, uuid),
  app.current_owned_gym_managed_appointments(uuid),
  app.save_owned_gym_managed_appointment(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role, app_runtime;
grant execute on function app.current_owned_gym_managed_appointments(uuid),
  app.save_owned_gym_managed_appointment(uuid, uuid, jsonb) to app_runtime;
