-- MOV-447: gym-owned listings are independent from coach scheduling authority.
alter table app.gym_community_applications add unique (id, run_id);

create table app.gym_team_members (
  id uuid primary key,
  gym_id uuid not null,
  run_id uuid not null,
  name text not null check (length(btrim(name)) between 2 and 80 and name !~ '[[:cntrl:]]'),
  linked_profile_id uuid,
  invite_id uuid unique,
  invite_email text,
  invite_expires_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  unique (gym_id,id),
  unique (gym_id,linked_profile_id),
  foreign key (gym_id,run_id) references app.gym_community_applications(id,run_id) on delete restrict,
  foreign key (run_id,linked_profile_id) references app.demo_run_participants(run_id,profile_id) on delete restrict,
  check (
    (invite_id is null and invite_email is null and invite_expires_at is null and linked_profile_id is null)
    or (invite_id is not null and linked_profile_id is not null and invite_email is null and invite_expires_at is null)
    or (invite_id is not null and linked_profile_id is null and invite_email is not null and invite_expires_at is not null)
  ),
  check (invite_email is null or (length(invite_email)<=254 and invite_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
);

create table app.gym_group_classes (
  id uuid primary key,
  gym_id uuid not null references app.gym_community_applications(id) on delete restrict,
  instructor_id uuid not null,
  name text not null check (length(btrim(name)) between 2 and 80 and name !~ '[[:cntrl:]]'),
  starts_at timestamptz not null,
  duration_minutes integer not null check (duration_minutes between 15 and 180),
  amount_cents integer not null check (amount_cents between 0 and 1000000),
  published boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  foreign key (gym_id,instructor_id) references app.gym_team_members(gym_id,id) on delete restrict
);
create index gym_public_classes_start on app.gym_group_classes(gym_id,starts_at,id) where published;

create table app.gym_appointments (
  id uuid primary key,
  gym_id uuid not null references app.gym_community_applications(id) on delete restrict,
  name text not null check (length(btrim(name)) between 2 and 80 and name !~ '[[:cntrl:]]'),
  description text not null check (length(description)<=1000),
  published boolean not null default false,
  revision integer not null default 1 check (revision>0),
  unique (gym_id,id)
);
create index gym_appointments_by_gym on app.gym_appointments(gym_id,published,id);

create table app.gym_appointment_offers (
  gym_id uuid not null,
  appointment_id uuid not null,
  member_id uuid not null,
  type_id uuid not null references app.coach_session_types(id) on delete cascade,
  primary key (appointment_id,member_id),
  foreign key (gym_id,appointment_id) references app.gym_appointments(gym_id,id) on delete cascade,
  foreign key (gym_id,member_id) references app.gym_team_members(gym_id,id) on delete restrict
);

create table app.gym_workspace_commands (
  gym_id uuid not null references app.gym_community_applications(id) on delete restrict,
  command_id uuid not null,
  payload_digest bytea not null check (octet_length(payload_digest)=32),
  primary key (gym_id,command_id)
);

do $$
declare relation text;
begin
  foreach relation in array array['gym_team_members','gym_group_classes','gym_appointments','gym_appointment_offers','gym_workspace_commands'] loop
    execute format('alter table app.%I owner to app_owner',relation);
    execute format('alter table app.%I enable row level security',relation);
    execute format('alter table app.%I force row level security',relation);
    execute format('revoke all on app.%I from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker',relation);
    execute format('create policy internal on app.%I to app_owner using(true) with check(true)',relation);
  end loop;
end $$;

-- Existing gyms remain venues. Only the exact approved owner can enable a
-- new venue identity for a published gym community.
create policy gym_workspace_insert on app.gyms for insert to app_owner with check (
  exists (select 1 from app.gym_community_applications g where g.id=gyms.id
    and g.run_id=gyms.run_id and g.status='approved' and g.published
    and app.authorized_actor_context_valid(g.profile_id,g.run_id,null))
);

create function app.gym_workspace_venue_active(gym_id uuid, dataset uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (select 1 from app.gyms g where g.id=gym_id and g.run_id=dataset and g.status='active')
$$;
alter function app.gym_workspace_venue_active(uuid,uuid) owner to postgres;
revoke all on function app.gym_workspace_venue_active(uuid,uuid)
  from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker;
grant execute on function app.gym_workspace_venue_active(uuid,uuid) to app_owner;

-- This helper emits only public, eligible coach terms for an exact linked
-- gym and training location. Drafts, hidden rates and unrelated venues stay private.
create function app.gym_workspace_eligible_offers(requested_gym uuid)
returns table (member_id uuid,type_id uuid,projection jsonb)
language sql stable security definer set search_path='' as $$
  select member.id,t.id,jsonb_build_object(
    'memberId',member.id,'typeId',t.id,'coachName',c.display_name,'coachSlug',c.public_slug,
    'typeName',t.name,'durationMinutes',t.duration_minutes,'locationId',venue.id,
    'startingRate',app.public_coach_starting_rate_projection(c.run_id,c.profile_id))
  from app.gym_community_applications gym
  join app.gyms facility on facility.id=gym.id and facility.run_id=gym.run_id and facility.status='active'
  join app.gym_team_members member on member.gym_id=gym.id and member.run_id=gym.run_id
  join app.coach_profiles c on c.run_id=gym.run_id and c.profile_id=member.linked_profile_id
  join app.coach_session_types t on t.run_id=c.run_id and t.coach_profile_id=c.profile_id
    and t.format='private' and t.bookable and not t.archived
  join lateral (
    select loc.id from app.coach_training_locations loc
    where loc.run_id=c.run_id and loc.profile_id=c.profile_id and loc.status='active'
      and loc.selected_gym_id=facility.id and (t.default_location_id is null or t.default_location_id=loc.id)
    order by loc.sort_order,loc.id limit 1
  ) venue on true
  where gym.id=requested_gym and gym.status='approved'
    and app.staff_account_active(c.profile_id,c.run_id)
    and app.coach_website_is_public(c.run_id,c.profile_id)
$$;
alter function app.gym_workspace_eligible_offers(uuid) owner to postgres;
revoke all on function app.gym_workspace_eligible_offers(uuid)
  from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker;
grant execute on function app.gym_workspace_eligible_offers(uuid) to app_owner;

create function app.gym_workspace_classes(requested_gym uuid, owner_view boolean) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(row.item order by row.starts_at,row.id),'[]'::jsonb) from (
    select c.id,c.starts_at,jsonb_build_object('id',c.id,'name',c.name,'instructor',m.name,
      'startsAt',c.starts_at,'durationMinutes',c.duration_minutes,'amountCents',c.amount_cents)
      || case when owner_view then jsonb_build_object('instructorId',m.id,'published',c.published,'revision',c.revision)
        else '{}'::jsonb end item
    from app.gym_group_classes c join app.gym_team_members m on m.gym_id=c.gym_id and m.id=c.instructor_id
    where c.gym_id=requested_gym and (owner_view or c.published) and c.starts_at>statement_timestamp()
    order by c.starts_at,c.id limit 50
  ) row
$$;

create function app.current_gym_workspace() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare gym app.gym_community_applications;
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'gym workspace unavailable' using errcode='42501';
  end if;
  select * into gym from app.gym_community_applications g where
    g.profile_id=current_setting('app.current_profile_id')::uuid and g.run_id=current_setting('app.current_run_id')::uuid
    and g.status='approved' and app.staff_account_active(g.profile_id,g.run_id);
  if not found then return null; end if;
  return app.gym_community_projection(gym) || jsonb_build_object(
    'published',gym.published,'venueEnabled',app.gym_workspace_venue_active(gym.id,gym.run_id),
    'team',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'revision',m.revision,
      'status',case when m.linked_profile_id is not null then 'linked'
        when m.invite_expires_at>statement_timestamp() then 'invited' else 'name-only' end,
      'invitationId',case when m.invite_expires_at>statement_timestamp() then m.invite_id end)
      order by lower(m.name),m.id),'[]'::jsonb) from app.gym_team_members m where m.gym_id=gym.id),
    'classes',app.gym_workspace_classes(gym.id,true),
    'eligibleOffers',(select coalesce(jsonb_agg(e.projection order by e.projection->>'coachName',e.projection->>'typeName',e.type_id),'[]'::jsonb)
      from app.gym_workspace_eligible_offers(gym.id) e),
    'appointments',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'description',a.description,
      'published',a.published,'revision',a.revision,'selections',
        (select coalesce(jsonb_agg(jsonb_build_object('memberId',o.member_id,'typeId',o.type_id)
          order by o.member_id),'[]'::jsonb) from app.gym_appointment_offers o where o.appointment_id=a.id))
      order by lower(a.name),a.id),'[]'::jsonb) from app.gym_appointments a where a.gym_id=gym.id));
end $$;

create function app.public_gym_workspace(requested_gym uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('classes',app.gym_workspace_classes(g.id,false),'appointments',(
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

create function app.mutate_gym_workspace(requested_gym uuid, request_id uuid, payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
  gym app.gym_community_applications;
  team app.gym_team_members;
  digest bytea;
  prior bytea;
  operation text;
  entity uuid;
  expected integer;
  local_start timestamp;
  class_start_at timestamptz;
  active boolean;
  snapshot jsonb;
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'gym workspace unavailable' using errcode='42501';
  end if;
  if request_id is null or jsonb_typeof(payload) is distinct from 'object' or length(payload::text)>8192 then
    raise exception 'invalid gym workspace command' using errcode='22023';
  end if;
  select * into gym from app.gym_community_applications g where g.id=requested_gym and g.status='approved'
    and g.run_id=current_setting('app.current_run_id')::uuid and g.profile_id=current_setting('app.current_profile_id')::uuid
    and app.staff_account_active(g.profile_id,g.run_id) for update;
  if not found then raise exception 'gym workspace unavailable' using errcode='42501'; end if;

  digest:=sha256(convert_to(payload::text,'UTF8'));
  select c.payload_digest into prior from app.gym_workspace_commands c
    where c.gym_id=gym.id and c.command_id=request_id;
  if found then
    if prior<>digest then raise exception 'gym command changed' using errcode='40001'; end if;
    return;
  end if;

  operation:=payload->>'action';
  entity:=(payload->>'id')::uuid;
  expected:=(payload->>'revision')::integer;
  active:=(payload->>'published')::boolean;
  case operation
    when 'venue' then
      if not gym.published then raise exception 'publish gym before enabling venue' using errcode='22023'; end if;
      if not app.gym_workspace_venue_active(gym.id,gym.run_id) then
        insert into app.gyms(id,run_id,slug,name,description,public_location_label,area,city,country_code,timezone,
          latitude,longitude,location_source,location_confirmed_at,status,record_source)
        values(gym.id,gym.run_id,'community-'||gym.id::text,gym.name,gym.description,gym.location_label,
          'Berlin','Berlin','DE','Europe/Berlin',gym.latitude,gym.longitude,'manual',gym.updated_at,'active','user');
      end if;
    when 'add-team' then
      if (select count(*) from app.gym_team_members where gym_id=gym.id)>=50 then
        raise exception 'gym team limit reached' using errcode='22023';
      end if;
      insert into app.gym_team_members(id,gym_id,run_id,name)
        values(entity,gym.id,gym.run_id,btrim(payload->>'name'));
    when 'invite','clear-link' then
      select * into team from app.gym_team_members where gym_id=gym.id and id=entity for update;
      if not found or team.revision is distinct from expected
        or (operation='invite' and team.linked_profile_id is not null) then
        raise exception 'gym team entry changed' using errcode='40001';
      end if;
      update app.gym_team_members set
        invite_id=case when operation='invite' then gen_random_uuid() end,
        invite_email=case when operation='invite' then lower(btrim(payload->>'email')) end,
        invite_expires_at=case when operation='invite' then statement_timestamp()+interval '7 days' end,
        linked_profile_id=null,revision=revision+1 where id=team.id;
    when 'class' then
      local_start:=(payload->>'localStart')::timestamp;
      class_start_at:=local_start at time zone 'Europe/Berlin';
      if local_start is null or class_start_at<=statement_timestamp() or class_start_at>statement_timestamp()+interval '1 year'
        or not app.coach_local_time_is_unambiguous(local_start,'Europe/Berlin') then
        raise exception 'invalid gym class start' using errcode='22023';
      end if;
      if not exists(select 1 from app.gym_team_members m where m.id=(payload->>'instructorId')::uuid and m.gym_id=gym.id) then
        raise exception 'gym class instructor changed' using errcode='40001';
      end if;
      if expected=0 then
        if (select count(*) from app.gym_group_classes c where c.gym_id=gym.id and c.starts_at>statement_timestamp())>=50 then
          raise exception 'upcoming gym class limit reached' using errcode='22023';
        end if;
        insert into app.gym_group_classes(id,gym_id,instructor_id,name,starts_at,duration_minutes,amount_cents,published)
          values(entity,gym.id,(payload->>'instructorId')::uuid,btrim(payload->>'name'),class_start_at,
            (payload->>'durationMinutes')::integer,(payload->>'amountCents')::integer,active);
      else
        update app.gym_group_classes c set instructor_id=(payload->>'instructorId')::uuid,name=btrim(payload->>'name'),
          starts_at=class_start_at,duration_minutes=(payload->>'durationMinutes')::integer,
          amount_cents=(payload->>'amountCents')::integer,published=active,revision=c.revision+1
          where c.id=entity and c.gym_id=gym.id and c.revision=expected and c.starts_at>statement_timestamp();
        if not found then raise exception 'gym class changed' using errcode='40001'; end if;
      end if;
    when 'appointment' then
      snapshot:=payload->'selections';
      if jsonb_typeof(snapshot) is distinct from 'array' or jsonb_array_length(snapshot) not between 1 and 12 then
        raise exception 'choose eligible gym coaches' using errcode='22023';
      end if;
      if (select count(distinct offered."memberId") from jsonb_to_recordset(snapshot) offered("memberId" uuid,"typeId" uuid))
        <>jsonb_array_length(snapshot) or exists (
          select 1 from jsonb_to_recordset(snapshot) offered("memberId" uuid,"typeId" uuid)
          where not exists (select 1 from app.gym_workspace_eligible_offers(gym.id) e
            where e.member_id=offered."memberId" and e.type_id=offered."typeId")
        ) then
        raise exception 'gym coach offer changed' using errcode='40001';
      end if;
      if expected=0 then
        if (select count(*) from app.gym_appointments a where a.gym_id=gym.id)>=30 then
          raise exception 'gym appointment limit reached' using errcode='22023';
        end if;
        insert into app.gym_appointments(id,gym_id,name,description,published)
          values(entity,gym.id,btrim(payload->>'name'),btrim(payload->>'description'),active);
      else
        update app.gym_appointments a set name=btrim(payload->>'name'),description=btrim(payload->>'description'),
          published=active,revision=a.revision+1
          where a.id=entity and a.gym_id=gym.id and a.revision=expected;
        if not found then raise exception 'gym appointment changed' using errcode='40001'; end if;
        delete from app.gym_appointment_offers o where o.appointment_id=entity and o.gym_id=gym.id;
      end if;
      insert into app.gym_appointment_offers(gym_id,appointment_id,member_id,type_id)
        select gym.id,entity,offered."memberId",offered."typeId"
        from jsonb_to_recordset(snapshot) offered("memberId" uuid,"typeId" uuid);
    when 'hide-appointment' then
      update app.gym_appointments a set published=false,revision=a.revision+1
        where a.id=entity and a.gym_id=gym.id and a.revision=expected;
      if not found then raise exception 'gym appointment changed' using errcode='40001'; end if;
    else raise exception 'invalid gym workspace command' using errcode='22023';
  end case;
  insert into app.gym_workspace_commands values(gym.id,request_id,digest);
end $$;

-- Email matching is limited to the exact currently verified auth user and
-- returns only a boolean. The application runtime cannot execute this helper.
create function app.gym_invite_matches_email(requested_email text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from auth.users u
    where u.id=nullif(current_setting('app.current_auth_user_id',true),'')::uuid
      and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
      and lower(u.email)=requested_email)
$$;
alter function app.gym_invite_matches_email(text) owner to postgres;
revoke all on function app.gym_invite_matches_email(text)
  from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker;
grant execute on function app.gym_invite_matches_email(text) to app_owner;

create function app.current_gym_team_invitation(token uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not app.authorized_actor_context_valid(null,null,null) then return null; end if;
  return (
    select jsonb_build_object('gymId',g.id,'gymName',g.name,'memberName',m.name,'accepted',m.linked_profile_id is not null)
    from app.gym_team_members m join app.gym_community_applications g on g.id=m.gym_id and g.run_id=m.run_id
    where m.invite_id=token and m.run_id=current_setting('app.current_run_id')::uuid
      and g.status='approved' and app.staff_account_active(g.profile_id,g.run_id)
      and (
        m.linked_profile_id=current_setting('app.current_profile_id')::uuid
        or (m.linked_profile_id is null and m.invite_expires_at>statement_timestamp() and app.gym_invite_matches_email(m.invite_email))
      )
  );
end $$;

create function app.respond_to_gym_team_invitation(token uuid, accepted boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare visible jsonb; member app.gym_team_members; actor uuid;
begin
  if accepted is null then raise exception 'invalid gym invitation response' using errcode='22023'; end if;
  visible:=app.current_gym_team_invitation(token);
  if visible is null then return false; end if;

  perform 1 from app.gym_community_applications g where g.id=(visible->>'gymId')::uuid
    and g.status='approved' and app.staff_account_active(g.profile_id,g.run_id) for update;
  if not found then return false; end if;
  -- Owner edits acquire the same gym lock before touching the team entry.
  visible:=app.current_gym_team_invitation(token);
  if visible is null then return false; end if;
  select * into strict member from app.gym_team_members where invite_id=token for update;
  actor:=current_setting('app.current_profile_id')::uuid;
  if accepted and member.linked_profile_id=actor then return true; end if;
  if accepted and exists(select 1 from app.gym_team_members m
    where m.gym_id=member.gym_id and m.linked_profile_id=actor) then
    raise exception 'coach already linked to gym team' using errcode='40001';
  end if;
  update app.gym_team_members set
    linked_profile_id=case when accepted then actor end,
    invite_id=case when accepted then token end,invite_email=null,invite_expires_at=null,revision=revision+1
    where id=member.id;
  return true;
end $$;

alter function app.gym_workspace_classes(uuid,boolean) owner to app_owner;
alter function app.current_gym_workspace() owner to app_owner;
alter function app.public_gym_workspace(uuid) owner to app_owner;
alter function app.mutate_gym_workspace(uuid,uuid,jsonb) owner to app_owner;
alter function app.current_gym_team_invitation(uuid) owner to app_owner;
alter function app.respond_to_gym_team_invitation(uuid,boolean) owner to app_owner;
revoke all on function app.gym_workspace_classes(uuid,boolean), app.current_gym_workspace(),
  app.public_gym_workspace(uuid), app.mutate_gym_workspace(uuid,uuid,jsonb),
  app.current_gym_team_invitation(uuid), app.respond_to_gym_team_invitation(uuid,boolean)
  from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker;
grant execute on function app.current_gym_workspace(), app.public_gym_workspace(uuid),
  app.mutate_gym_workspace(uuid,uuid,jsonb), app.current_gym_team_invitation(uuid),
  app.respond_to_gym_team_invitation(uuid,boolean) to app_runtime;
