-- MOV-447. Gym applications are scoped to the applicant and dataset.
-- Gym publication grants no coaching, booking, or staff authority.
create table app.gym_community_applications (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  profile_id uuid not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','suspended')),
  revision integer not null default 1 check (revision between 1 and 1000000),
  published boolean not null default false check (not published or status='approved'),
  name text not null check (length(name) between 2 and 80 and name !~ '[[:cntrl:]]'),
  description text not null check (length(description) between 40 and 1200 and description !~ '[[:cntrl:]]'),
  disciplines text[] not null check (cardinality(disciplines) between 1 and 8 and array_position(disciplines,null) is null
    and disciplines <@ array['Boxing','Muay Thai','Kickboxing','Brazilian Jiu-Jitsu','MMA','Wrestling','Fitness','Wellness']::text[]),
  location_label text not null check (length(location_label) between 2 and 240 and location_label !~ '[[:cntrl:]]'),
  latitude numeric(8,6) not null check (latitude between -90 and 90),
  longitude numeric(9,6) not null check (longitude between -180 and 180),
  phone_number text not null check (phone_number ~ '^\+[1-9][0-9]{6,14}$'),
  decision_reason text,
  submitted_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  decided_at timestamptz,
  unique (run_id, profile_id),
  foreign key (run_id, profile_id) references app.demo_run_participants(run_id,profile_id) on delete restrict
);
create index gym_application_queue_idx on app.gym_community_applications(run_id,status,submitted_at desc,id desc);
create index gym_community_public_idx on app.gym_community_applications(run_id,id) where published and status='approved';

create table app.gym_community_reviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references app.gym_community_applications(id) on delete restrict,
  run_id uuid not null,
  reviewer_id uuid not null,
  command_id uuid not null,
  application_revision integer not null,
  review_token text not null,
  previous_status text not null check (previous_status in ('pending','approved')),
  decision text not null check (decision in ('approved','rejected','suspended')),
  reason text not null check (length(reason) between 10 and 500 and reason !~ '[[:cntrl:]]'),
  created_at timestamptz not null default statement_timestamp(),
  foreign key (run_id,reviewer_id) references app.platform_staff(run_id,profile_id) on delete restrict,
  unique (run_id, reviewer_id, command_id),
  unique (application_id,application_revision)
);
create trigger immutable_gym_community_review before update or delete on app.gym_community_reviews
  for each row execute function app.reject_staff_audit_change();

alter table app.gym_community_applications owner to app_owner;
alter table app.gym_community_reviews owner to app_owner;
alter table app.gym_community_applications enable row level security;
alter table app.gym_community_applications force row level security;
alter table app.gym_community_reviews enable row level security;
alter table app.gym_community_reviews force row level security;
revoke all on app.gym_community_applications,app.gym_community_reviews
  from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker;
create policy internal on app.gym_community_applications to app_owner using(true) with check(true);
create policy internal on app.gym_community_reviews to app_owner using(true) with check(true);

create function app.gym_community_projection(application app.gym_community_applications) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',application.id,'name',application.name,'description',application.description,
    'disciplines',application.disciplines,'locationLabel',application.location_label,
    'latitude',application.latitude,'longitude',application.longitude);
$$;

create function app.current_owned_gym_application() returns jsonb
language plpgsql security definer set search_path='' as $$
declare application app.gym_community_applications;
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'gym application access unavailable' using errcode='42501';
  end if;
  select * into application from app.gym_community_applications
    where profile_id=current_setting('app.current_profile_id')::uuid and run_id=current_setting('app.current_run_id')::uuid;
  if not found then return null; end if;
  return app.gym_community_projection(application) || jsonb_build_object(
    'status', application.status,'revision',application.revision,'published',application.published,
    'phoneNumber',application.phone_number,'decisionReason',application.decision_reason);
end $$;

create function app.save_owned_gym_application(expected_revision integer, requested_name text, requested_description text,
  requested_disciplines text[], requested_label text, requested_latitude numeric, requested_longitude numeric, requested_phone text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare application app.gym_community_applications;
  owner_profile uuid;
  dataset uuid;
  categories text[];
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'gym application access unavailable' using errcode='42501';
  end if;
  if expected_revision is null or expected_revision not between 0 and 999999
    or cardinality(requested_disciplines) not between 1 and 8 then
    raise exception 'invalid gym application' using errcode='22023';
  end if;
  owner_profile:=current_setting('app.current_profile_id')::uuid;
  dataset:=current_setting('app.current_run_id')::uuid;
  select array(select distinct discipline from unnest(requested_disciplines) as discipline order by discipline) into categories;
  perform pg_advisory_xact_lock(hashtextextended(dataset::text||':'||owner_profile::text,447));
  select * into application from app.gym_community_applications where run_id=dataset and profile_id=owner_profile for update;
  if application.status='pending' and expected_revision in (application.revision,application.revision-1)
    and (application.name,application.description,application.disciplines,application.location_label,
      application.latitude,application.longitude,application.phone_number) is not distinct from
    (requested_name,requested_description,categories,requested_label,round(requested_latitude,6),round(requested_longitude,6),requested_phone) then
    return app.current_owned_gym_application();
  end if;
  if coalesce(application.revision,0)<>expected_revision or application.status in ('approved','suspended') then
    raise exception 'gym application changed' using errcode='40001';
  end if;
  insert into app.gym_community_applications(run_id,profile_id,name,description,disciplines,location_label,latitude,longitude,phone_number)
    values(dataset,owner_profile,requested_name,requested_description,categories,requested_label,requested_latitude,requested_longitude,requested_phone)
    on conflict(run_id,profile_id) do update set
      name=excluded.name,description=excluded.description,disciplines=excluded.disciplines,
      location_label=excluded.location_label,latitude=excluded.latitude,longitude=excluded.longitude,phone_number=excluded.phone_number,
      revision=gym_community_applications.revision+1,
      submitted_at=case when gym_community_applications.status='rejected' then statement_timestamp() else gym_community_applications.submitted_at end,
      status='pending',updated_at=statement_timestamp(),decided_at=null,decision_reason=null;
  return app.current_owned_gym_application();
end $$;

create function app.set_owned_gym_publication(expected_revision integer, requested_publication boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare application app.gym_community_applications;
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'gym application access unavailable' using errcode='42501';
  end if;
  select * into application from app.gym_community_applications
    where profile_id=current_setting('app.current_profile_id')::uuid and run_id=current_setting('app.current_run_id')::uuid for update;
  if not found or application.status<>'approved' then raise exception 'gym publication unavailable' using errcode='42501'; end if;
  if expected_revision is null or expected_revision not between 1 and 999999 or requested_publication is null then
    raise exception 'invalid gym publication' using errcode='22023';
  end if;
  if application.published=requested_publication and expected_revision in (application.revision,application.revision-1) then
    return app.current_owned_gym_application();
  end if;
  if application.revision<>expected_revision then raise exception 'gym publication changed' using errcode='40001'; end if;
  update app.gym_community_applications set published=requested_publication,revision=revision+1,updated_at=statement_timestamp()
    where id=application.id;
  return app.current_owned_gym_application();
end $$;

create function app.public_gym_communities(requested_id uuid default null, after_id uuid default null, requested_limit integer default 26)
returns setof jsonb language sql stable security definer set search_path='' as $$
  select app.gym_community_projection(a) from app.gym_community_applications a
  where a.status='approved' and a.published and app.staff_account_active(a.profile_id,a.run_id)
    and (requested_id is null or a.id=requested_id) and (after_id is null or a.id>after_id)
  order by a.id limit greatest(1,least(101,coalesce(requested_limit,26)));
$$;

create function app.gym_community_review_token(application_id uuid, revision integer) returns text
language sql immutable set search_path='' as $$
  select encode(sha256(convert_to(application_id::text||':'||revision::text,'UTF8')),'hex');
$$;

create function app.staff_gym_applicant_email(target_profile uuid, target_run uuid) returns text
language plpgsql security definer set search_path='' as $$
declare email text;
begin
  perform app.require_platform_staff();
  if target_run<>current_setting('app.current_run_id')::uuid or not app.staff_account_active(target_profile,target_run) then
    raise exception 'gym applicant unavailable' using errcode='42501';
  end if;
  select u.email into email from app.profiles p join auth.users u on u.id=p.auth_user_id where p.id=target_profile;
  return email;
end $$;

create function app.staff_gym_review_queue(requested_status text, before_at timestamptz, before_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform app.require_platform_staff();
  if requested_status is null or requested_status not in ('pending','approved','rejected','suspended')
    or (before_at is null)<>(before_id is null) then raise exception 'invalid gym queue' using errcode='22023'; end if;
  with matched as (
    select a.* from app.gym_community_applications a
    where a.run_id=current_setting('app.current_run_id')::uuid and a.status=requested_status
      and app.staff_account_active(a.profile_id,a.run_id)
      and (before_at is null or (a.submitted_at,a.id)<(before_at,before_id))
    order by a.submitted_at desc,a.id desc limit 21
  ), items as (select * from matched order by submitted_at desc,id desc limit 20)
  select jsonb_build_object('filter',requested_status,'hasMore',(select count(*)>20 from matched),'items',
    coalesce(jsonb_agg(jsonb_build_object('profileId',id,'displayName',name,'status',status,'revision',revision,
      'submittedAt',submitted_at,'reviewReady',true) order by submitted_at desc,id desc),'[]'::jsonb)) into result from items;
  return result;
end $$;

create function app.staff_gym_review_detail(requested_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare staff_profile uuid; application app.gym_community_applications;
begin
  staff_profile:=app.require_platform_staff();
  select * into application from app.gym_community_applications where id=requested_id and run_id=current_setting('app.current_run_id')::uuid;
  if not found or not app.staff_account_active(application.profile_id,application.run_id) then return null; end if;
  return jsonb_build_object('profileId',application.id,'displayName',application.name,'status',application.status,'revision',application.revision,
    'submittedAt',application.submitted_at,'decidedAt',application.decided_at,'bio',application.description,'timezone','Europe/Berlin',
    'visibility',case when application.published then 'visible' else 'hidden' end,'locationLabel',application.location_label,
    'locationConfirmed',true,'profileUpdatedAt',application.updated_at,'email',app.staff_gym_applicant_email(application.profile_id,application.run_id),
    'disciplines',application.disciplines,'isSelf',staff_profile=application.profile_id,
    'contact',jsonb_build_object('phoneNumber',application.phone_number,'revision',application.revision,'instagramUrl',null,'facebookUrl',null,'linkedinUrl',null),
    'reviewToken',app.gym_community_review_token(application.id,application.revision),
    'history',coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'applicationRevision',h.application_revision,'previousStatus',h.previous_status,
       'decision',h.decision,'reason',h.reason,'reviewerReference','staff:'||h.reviewer_id::text,'reviewSource','staff-panel',
       'policyVersion','movx-gym-application-v1','createdAt',h.created_at) order by h.created_at desc,h.id desc)
      from (select * from app.gym_community_reviews where application_id=application.id order by created_at desc,id desc limit 20) h),'[]'::jsonb));
end $$;

create function app.staff_review_gym_application(requested_id uuid, expected_revision integer, expected_token text,
  requested_decision text, requested_reason text, requested_command uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare staff_profile uuid; application app.gym_community_applications; receipt app.gym_community_reviews;
  normalized_reason text:=btrim(regexp_replace(requested_reason,'[[:space:]]+',' ','g'));
begin
  staff_profile:=app.require_platform_staff();
  if requested_command is null or expected_revision is null or expected_revision not between 1 and 999999
    or expected_token is null or expected_token !~ '^[a-f0-9]{64}$' or requested_decision is null
    or requested_decision not in ('approved','rejected','suspended') or normalized_reason is null
    or length(normalized_reason) not between 10 and 500 or normalized_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid gym review' using errcode='22023';
  end if;
  select * into application from app.gym_community_applications where id=requested_id and run_id=current_setting('app.current_run_id')::uuid for update;
  if not found or application.profile_id=staff_profile or not app.staff_account_active(application.profile_id,application.run_id) then
    raise exception 'gym review access unavailable' using errcode='42501';
  end if;
  select * into receipt from app.gym_community_reviews
    where run_id=application.run_id and reviewer_id=staff_profile and command_id=requested_command;
  if found then
    if (receipt.application_id,receipt.application_revision,receipt.review_token,receipt.decision,receipt.reason)
      is distinct from (requested_id,expected_revision,expected_token,requested_decision,normalized_reason) then
      raise exception 'gym review command changed' using errcode='40001';
    end if;
    return jsonb_build_object('reviewEventId',receipt.id,'decision',receipt.decision,'currentStatus',application.status,'replayed',true);
  end if;
  if application.revision<>expected_revision or app.gym_community_review_token(application.id,application.revision)<>expected_token
    or not ((application.status='pending' and requested_decision in ('approved','rejected'))
      or (application.status='approved' and requested_decision='suspended')) then
    raise exception 'gym review changed' using errcode='40001';
  end if;
  insert into app.gym_community_reviews(application_id,run_id,reviewer_id,command_id,application_revision,review_token,previous_status,decision,reason)
    values(application.id,application.run_id,staff_profile,requested_command,expected_revision,expected_token,application.status,requested_decision,normalized_reason)
    returning * into receipt;
  update app.gym_community_applications set status=requested_decision,published=false,revision=revision+1,
    updated_at=statement_timestamp(),decided_at=statement_timestamp(),decision_reason=normalized_reason where id=application.id;
  return jsonb_build_object('reviewEventId',receipt.id,'decision',receipt.decision,'currentStatus',requested_decision,'replayed',false);
end $$;

alter function app.gym_community_projection(app.gym_community_applications) owner to app_owner;
alter function app.current_owned_gym_application() owner to app_owner;
alter function app.save_owned_gym_application(integer,text,text,text[],text,numeric,numeric,text) owner to app_owner;
alter function app.set_owned_gym_publication(integer,boolean) owner to app_owner;
alter function app.public_gym_communities(uuid,uuid,integer) owner to app_owner;
alter function app.gym_community_review_token(uuid,integer) owner to app_owner;
alter function app.staff_gym_applicant_email(uuid,uuid) owner to postgres;
alter function app.staff_gym_review_queue(text,timestamptz,uuid) owner to app_owner;
alter function app.staff_gym_review_detail(uuid) owner to app_owner;
alter function app.staff_review_gym_application(uuid,integer,text,text,text,uuid) owner to app_owner;
revoke all on function app.gym_community_projection(app.gym_community_applications),app.current_owned_gym_application(),
  app.save_owned_gym_application(integer,text,text,text[],text,numeric,numeric,text),app.set_owned_gym_publication(integer,boolean),
  app.public_gym_communities(uuid,uuid,integer),app.gym_community_review_token(uuid,integer),app.staff_gym_applicant_email(uuid,uuid),
  app.staff_gym_review_queue(text,timestamptz,uuid),app.staff_gym_review_detail(uuid),app.staff_review_gym_application(uuid,integer,text,text,text,uuid)
  from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker;
grant execute on function app.staff_gym_applicant_email(uuid,uuid) to app_owner;
grant execute on function app.current_owned_gym_application(),app.save_owned_gym_application(integer,text,text,text[],text,numeric,numeric,text),
  app.set_owned_gym_publication(integer,boolean),app.public_gym_communities(uuid,uuid,integer),app.staff_gym_review_queue(text,timestamptz,uuid),
  app.staff_gym_review_detail(uuid),app.staff_review_gym_application(uuid,integer,text,text,text,uuid) to app_runtime;
