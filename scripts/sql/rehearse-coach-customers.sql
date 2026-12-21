-- Run only from the owned disposable Customers database rehearsal.
create function pg_temp.assert_true(ok boolean, description text) returns void language plpgsql as $test$
begin
  if ok is distinct from true then raise exception 'Failed: %', description; end if;
end $test$;

create function pg_temp.actor_context(auth_user uuid, profile uuid, dataset uuid) returns void language sql as $test$
  select set_config('app.current_auth_user_id', auth_user::text, true),
    set_config('app.current_profile_id', profile::text, true),
    set_config('app.current_run_id', dataset::text, true),
    set_config('app.current_run_role', 'member', true);
$test$;

select gen_random_uuid() coach_auth, gen_random_uuid() outsider_auth,
       gen_random_uuid() attendee_auth, gen_random_uuid() follower_auth,
       gen_random_uuid() pending_auth, gen_random_uuid() unfollowed_auth,
       gen_random_uuid() class_id, gen_random_uuid() approved_registration,
       gen_random_uuid() pending_registration \gset
insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values
  (:'coach_auth','customer-coach@fixture.test',now(),false,false),
  (:'outsider_auth','customer-outsider@fixture.test',now(),false,false),
  (:'attendee_auth','class-attendee@fixture.test',now(),false,false),
  (:'follower_auth','community-follower@fixture.test',now(),false,false),
  (:'pending_auth','pending-attendance@fixture.test',now(),false,false),
  (:'unfollowed_auth','existing-unfollow@fixture.test',now(),false,false);
select identity_profile_id coach, identity_run_id dataset
  from app.enroll_application_identity(:'coach_auth','Roster coach') \gset
select identity_profile_id outsider from app.enroll_application_identity(:'outsider_auth','Another coach') \gset
select identity_profile_id attendee from app.enroll_application_identity(:'attendee_auth','Class attendee') \gset
select identity_profile_id follower from app.enroll_application_identity(:'follower_auth','Community follower') \gset
select identity_profile_id pending from app.enroll_application_identity(:'pending_auth','Pending attendee') \gset
select identity_profile_id unfollowed from app.enroll_application_identity(:'unfollowed_auth','Unfollowed customer') \gset

set local role app_runtime;
select pg_temp.actor_context(:'coach_auth', :'coach', :'dataset');
select app.submit_owned_coach_application();
select app.save_owned_coach_application_contact(0,
  '{"phoneNumber":"+12025550129","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}');
select app.upsert_owned_coach_profile('Roster coach','Coach for isolated customer directory checks.',array['Boxing'],'Europe/Berlin','hidden','40000000-0000-4000-8000-000000000001',null,null,null,null,null);
select pg_temp.actor_context(:'outsider_auth', :'outsider', :'dataset');
select app.submit_owned_coach_application();
select app.save_owned_coach_application_contact(0,
  '{"phoneNumber":"+12025550131","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}');
select app.upsert_owned_coach_profile('Another coach','Another coach for isolated customer directory checks.',array['Boxing'],'Europe/Berlin','hidden','40000000-0000-4000-8000-000000000001',null,null,null,null,null);
reset role;
select app.review_coach_application(:'coach','pending','approved','Disposable customer roster fixture.','database-test','movx-identity-application-v1');
select app.review_coach_application(:'outsider','pending','approved','Disposable customer isolation fixture.','database-test','movx-identity-application-v1');
update app.coach_profiles set visibility = 'visible' where profile_id in (:'coach', :'outsider');
insert into app.coach_group_sessions(
  id,run_id,coach_profile_id,slug,title,description,discipline,intended_level,
  training_location_id,venue_snapshot,starts_at,ends_at,decision_deadline_at,minimum_participants,
  maximum_participants,price_cents,status,created_at,published_at,confirmed_at,confirmed_by_profile_id
)
select :'class_id', l.run_id, l.profile_id, 'group-'||replace(:'class_id','-',''),
  'Customer class','Disposable class','Boxing','All levels',l.id,
  jsonb_build_object('id',l.id,'name',l.public_name,'label',l.public_location_label,
    'kind',l.location_kind,'latitude',l.latitude,'longitude',l.longitude),
  date_trunc('day',now())+interval '4 days 12 hours',date_trunc('day',now())+interval '4 days 13 hours',
  now()+interval '3 days',1,5,0,'confirmed',now()-interval '3 minutes',now()-interval '2 minutes',
  now()-interval '1 minute',l.profile_id
from app.coach_training_locations l where l.profile_id = :'coach' and l.is_primary;

insert into app.coach_community_follows values
  (:'dataset', :'coach', :'attendee', true, 1, gen_random_uuid()),
  (:'dataset', :'coach', :'follower', true, 1, gen_random_uuid()),
  (:'dataset', :'coach', :'unfollowed', false, 1, gen_random_uuid()),
  (:'dataset', :'outsider', :'pending', true, 1, gen_random_uuid());

set local role app_runtime;
select pg_temp.actor_context(:'attendee_auth', :'attendee', :'dataset');
select app.group_session_command('join',jsonb_build_object('id',:'class_id','registrationId',:'approved_registration'));
select pg_temp.actor_context(:'pending_auth', :'pending', :'dataset');
select app.group_session_command('join',jsonb_build_object('id',:'class_id','registrationId',:'pending_registration'));
select pg_temp.actor_context(:'coach_auth', :'coach', :'dataset');
select app.group_session_command('approve-registration',jsonb_build_object('id',:'class_id','registrationId',:'approved_registration'));
select app.external_clients('create',jsonb_build_object('operationId',gen_random_uuid(),'name','Class attendee','email','private-contact@fixture.test'))->'client'->>'id' as external_id \gset
select app.external_clients('create',jsonb_build_object('operationId',gen_random_uuid(),'name','Explicit link','email',null))->'client'->>'id' as linked_id \gset
reset role;
update app.coach_external_clients set linked_profile_id=:'attendee', linked_at=statement_timestamp() where id=:'linked_id';

set local role app_runtime;
select pg_temp.actor_context(:'coach_auth', :'coach', :'dataset');
select coalesce(jsonb_agg(projection),'[]'::jsonb) before_roster from app.current_coach_athletes('all',51) \gset
reset role;
select md5(
  (select jsonb_agg(to_jsonb(r) order by id)::text from app.coach_group_registrations r) ||
  (select jsonb_agg(to_jsonb(r) order by id)::text from app.coach_external_clients r) ||
  (select jsonb_agg(to_jsonb(r) order by follower_profile_id)::text from app.coach_community_follows r)
) fixture_fingerprint \gset

-- Install customer migration here.

select pg_temp.assert_true(
  :'fixture_fingerprint' = md5(
    (select jsonb_agg(to_jsonb(r) order by id)::text from app.coach_group_registrations r) ||
    (select jsonb_agg(to_jsonb(r) order by id)::text from app.coach_external_clients r) ||
    (select jsonb_agg(to_jsonb(r) order by follower_profile_id)::text from app.coach_community_follows r)
  ),
  'customer read migration preserves registrations, contacts and follows'
);
select pg_temp.assert_true(not has_function_privilege('authenticated','app.current_coach_customers(text,integer,text,timestamptz,text)','execute'), 'browser role cannot call customer read');
select pg_temp.assert_true(not has_table_privilege('app_runtime','app.coach_community_follows','select'), 'runtime cannot read raw followers');

set local role app_runtime;
select pg_temp.actor_context(:'coach_auth', :'coach', :'dataset');
select pg_temp.assert_true(
  (select coalesce(jsonb_agg(projection),'[]'::jsonb) = :'before_roster'::jsonb from app.current_coach_athletes('all',51)),
  'legacy roster projection is identical after upgrade'
);
select pg_temp.assert_true(
  (select count(*)=1 and bool_and(projection->>'profileId'=:'attendee' and projection->>'follower'='true')
   from app.current_coach_customers('attendees',21,'',null,null)),
  'only approved participants in the owned confirmed activity are attendees'
);
select pg_temp.assert_true(
  (select count(*)=2 from app.current_coach_customers('followers',21,'',null,null)),
  'only active followers of the exact host are listed'
);
select pg_temp.assert_true(
  (select count(*)=2 and bool_or(projection->>'profileId'=:'attendee')
   from app.current_coach_customers('external-customers',21,'',null,null)),
  'external directory retains explicit links and independent contacts'
);
select pg_temp.assert_true(
  (select count(*)=3 and sum(case when projection->>'name'='Class attendee' then 1 else 0 end)=2
   from app.current_coach_customers('customers',21,'',null,null)),
  'All merges exact identities without merging a matching name'
);
select pg_temp.assert_true(
  (select count(*)=1 and bool_and(projection->>'profileId'=:'follower' and projection->>'rosterRelationship'='false')
   from app.current_coach_customers('customers',1,'COMMUNITY FOL',null,null)),
  'literal case-insensitive search applies before bounding'
);
select projection->>'key' first_key, projection->>'sortAt' first_at
  from app.current_coach_customers('customers',1,'',null,null) \gset
select pg_temp.assert_true(
  (select count(*)=2 and not bool_or(projection->>'key'=:'first_key')
   from app.current_coach_customers('customers',21,'',:'first_at',:'first_key')),
  'cursor continues after the exact customer row'
);
select pg_temp.assert_true(
  not exists(select from app.current_coach_customers('customers',21,'',null,null)
    where projection ?| array['email','phone','contactEmail']),
  'customer rows exclude contact details'
);

select pg_temp.actor_context(:'outsider_auth', :'outsider', :'dataset');
select pg_temp.assert_true(
  (select count(*)=1 and bool_and(projection->>'profileId'=:'pending')
   from app.current_coach_customers('customers',21,'',null,null)),
  'another coach sees only their own relationships'
);
select pg_temp.actor_context(:'attendee_auth', :'attendee', :'dataset');
do $test$ begin
  perform app.current_coach_customers('customers',21,'',null,null);
  raise exception 'ordinary account unexpectedly read the Customers directory';
exception when insufficient_privilege then null;
end $test$;
select pg_temp.actor_context(:'coach_auth', :'coach', gen_random_uuid());
do $test$ begin
  perform app.current_coach_customers('customers',21,'',null,null);
  raise exception 'wrong dataset unexpectedly read Customers';
exception when insufficient_privilege then null;
end $test$;
reset role;
