import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  assertLocalSupabaseConfiguration,
  LOCAL_SUPABASE_DATABASE_CONTAINER,
} from "./lib/local-supabase-project.mjs";

assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const database = "mov447_workspace_" + randomUUID().replaceAll("-", "");
const migration = readFileSync(
  "supabase/migration-history/20261223000200/20261221000900_gym_workspace.sql",
  "utf8",
);
const id = () => "'" + randomUUID() + "'";
const owner = id();
const first = id();
const second = id();
const outsider = id();
const member1 = id();
const member2 = id();
const member3 = id();
const classId = id();
const appointmentId = id();
const classCommand = id();

function docker(args, input) {
  return execFileSync(
    "docker",
    [
      "exec",
      ...(input === undefined ? [] : ["-i"]),
      LOCAL_SUPABASE_DATABASE_CONTAINER,
      ...args,
    ],
    {
      input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
}

function sql(source, user = "postgres") {
  return docker(
    ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", user, "-d", database],
    source,
  );
}

function actor(authId, profile) {
  return `select set_config('app.current_auth_user_id',${authId},false),
    set_config('app.current_profile_id',:'${profile}',false),set_config('app.current_run_id',:'dataset',false),
    set_config('app.current_run_role','member',false);`;
}

function mutate(data, command = id()) {
  return `select app.mutate_gym_workspace(:'gym',${command},${data});`;
}

function coachSetup(authId, profile, label, duration, starts) {
  return `${actor(authId, profile)}
    select app.submit_owned_coach_application();
    select app.save_owned_coach_application_contact(0,'{"phoneNumber":"+4915123456789","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}');
    select app.upsert_owned_coach_profile('${label}','An isolated gym appointment coach with a confirmed Berlin training location.',
      array['Boxing'],'Europe/Berlin','hidden',:'gym'::uuid,null,null,null,null,null);
    reset role;
    select app.review_coach_application(:'${profile}','pending','approved','Approved disposable gym rehearsal coach.','local-test','movx-identity-application-v1');
    update app.coach_profiles set visibility='visible' where profile_id=:'${profile}';
    select id as ${profile}_venue from app.coach_training_locations where profile_id=:'${profile}' and is_primary \\gset
    select public_slug as ${profile}_slug from app.coach_profiles where profile_id=:'${profile}' \\gset
    select id as ${profile}_type from app.coach_session_types where coach_profile_id=:'${profile}' and format='private' \\gset
    select to_jsonb(updated_at)#>>'{}' as ${profile}_stamp from app.coach_training_locations where id=:'${profile}_venue' \\gset
    set role app_runtime;
    select app.mutate_owned_coach_session_type(${id()}, jsonb_build_object('action','save','id',:'${profile}_type',
      'expectedRevision',0,'format','private','name','${label} private training','description','','color','#692784',
      'durationMinutes',${duration},'defaultLocationId',:'${profile}_venue','bookable',true));
    select pg_temp.ok((app.save_owned_effective_coach_availability(jsonb_build_object(
      'kind','dates','operationId',gen_random_uuid(),'expectedRevision',0,
      'dates',jsonb_build_array(jsonb_build_object('mode','custom','date',:'target',
        'hours',(select jsonb_agg(jsonb_build_object('localStartTime',h,'locationId',:'${profile}_venue',
          'locationUpdatedAt',:'${profile}_stamp')) from unnest(array[${starts}]) h)))))->>'outcome')='saved',
      'save coach hours');`;
}

let created = false;
try {
  const schema = docker([
    "pg_dump",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
    "--schema-only",
  ]);
  docker(["createdb", "-U", "supabase_admin", "-O", "postgres", database]);
  created = true;
  sql(schema, "supabase_admin");
  const alreadyInstalled =
    sql("select to_regclass('app.gym_team_members') is not null;").trim() ===
    "t";
  if (!alreadyInstalled) {
    sql("begin;\n" + migration + "\nrollback;");
    assert.equal(
      sql("select to_regclass('app.gym_team_members') is null;").trim(),
      "t",
    );
    sql("begin;\n" + migration + "\ncommit;");
  }
  sql("begin;\n" + readFileSync("supabase/seed.sql", "utf8") + "\ncommit;");

  const classData = `jsonb_build_object('action','class','id',${classId},'revision',0,'name','Gym group class',
    'instructorId',${member3},'localStart',:'target'||'T18:00','durationMinutes',60,'amountCents',1800,'published',true)`;
  const appointment = `jsonb_build_object('action','appointment','id',${appointmentId},'revision',0,'name','Private Training',
    'description','Two independent coach offers at the gym.','published',true,'selections',jsonb_build_array(
      jsonb_build_object('memberId',${member1},'typeId',:'first_profile_type'),
      jsonb_build_object('memberId',${member2},'typeId',:'second_profile_type')))`;

  const fixture = sql(`
    \\set VERBOSITY terse
    insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values
      (${owner},'gym-owner@fixture.test',now(),false,false),(${first},'gym-first@fixture.test',now(),false,false),
      (${second},'gym-second@fixture.test',now(),false,false),(${outsider},'gym-outsider@fixture.test',now(),false,false);
    select identity_profile_id as owner_profile,identity_run_id as dataset from app.enroll_application_identity(${owner},'Gym owner') \\gset
    select identity_profile_id as first_profile from app.enroll_application_identity(${first},'Coach Alina') \\gset
    select identity_profile_id as second_profile from app.enroll_application_identity(${second},'Coach Luka') \\gset
    select identity_profile_id as outside_profile from app.enroll_application_identity(${outsider},'Gym visitor') \\gset
    select ((clock_timestamp() at time zone 'Europe/Berlin')::date+4)::text target \\gset
    select set_config('TimeZone','UTC',false);
    create function pg_temp.ok(value boolean, explanation text) returns void language plpgsql as $test$
      begin if value is distinct from true then raise exception 'Failed: %',explanation; end if; end $test$;
    create function pg_temp.denied(command text, expected text) returns void language plpgsql as $test$
      begin execute command; raise exception 'Expected SQLSTATE %',expected;
      exception when others then if sqlstate<>expected then raise; end if;
      end $test$;
    select pg_temp.ok(not has_table_privilege('app_runtime','app.gym_team_members','select'), 'raw roster remains private');
    select pg_temp.ok(not has_function_privilege('authenticated','app.mutate_gym_workspace(uuid,uuid,jsonb)','execute'), 'browser role has no direct mutation');
    set role app_runtime;
    ${actor(owner, "owner_profile")}
    select app.save_owned_gym_application(0,'Roundhouse Club','A disposable Berlin gym with Boxing and Muay Thai classes.',
      array['Boxing'],'Berlin-Kreuzberg',52.499,13.418,'+12025550129')->>'id' gym \\gset
    select pg_temp.ok(app.current_gym_workspace() is null,'pending gym has no workspace authority');
    reset role;
    update app.gym_community_applications set status='approved' where id=:'gym' and profile_id=:'owner_profile';
    set role app_runtime;
    select app.set_owned_gym_publication(1,true);
    ${mutate("'{" + '"action":"venue"' + "}'")}
    select pg_temp.ok((app.current_gym_workspace()->>'venueEnabled')::boolean,'active approved gym venue');
    ${mutate(`jsonb_build_object('action','add-team','id',${member1},'name','Alina Weber')`)}
    ${mutate(`jsonb_build_object('action','add-team','id',${member2},'name','Luka Novak')`)}
    ${mutate(`jsonb_build_object('action','add-team','id',${member3},'name','Marta Klein')`)}
    ${mutate(`jsonb_build_object('action','invite','id',${member1},'revision',1,'email','gym-first@fixture.test')`)}
    ${mutate(`jsonb_build_object('action','invite','id',${member2},'revision',1,'email','gym-second@fixture.test')`)}
    select value->>'invitationId' first_invite from jsonb_array_elements(app.current_gym_workspace()->'team') where value->>'id'=${member1} \\gset
    select value->>'invitationId' second_invite from jsonb_array_elements(app.current_gym_workspace()->'team') where value->>'id'=${member2} \\gset
    ${mutate(classData, classCommand)}
    ${mutate(classData, classCommand)}
    select pg_temp.ok(app.current_gym_workspace()->'classes'->0->>'instructor'='Marta Klein','name-only instructor is usable');
    select pg_temp.denied(format('select app.mutate_gym_workspace(%L,%L,%L)',:'gym',${classCommand},'{"action":"venue"}'),'40001');
    ${mutate(`${classData}||'{"revision":1,"name":"Gym class updated"}'::jsonb`)}
    select pg_temp.ok(app.public_gym_workspace(:'gym')->'classes'->0->>'name'='Gym class updated','owner edit updates public schedule');
    ${actor(outsider, "outside_profile")}
    select pg_temp.ok(app.current_gym_workspace() is null,'unrelated actor has no gym workspace');
    select pg_temp.ok(app.current_gym_team_invitation(:'first_invite') is null,'wrong account cannot read invitation');
    select pg_temp.ok(not app.respond_to_gym_team_invitation(:'first_invite',true),'wrong account cannot accept invitation');
    select pg_temp.denied(format('select app.mutate_gym_workspace(%L,%L,%L)',:'gym',gen_random_uuid(),'{"action":"venue"}'),'42501');
    ${actor(second, "second_profile")}
    select pg_temp.ok(app.respond_to_gym_team_invitation(:'second_invite',true),'verified second coach accepts invite');
    ${actor(first, "first_profile")}
    select pg_temp.ok(app.respond_to_gym_team_invitation(:'first_invite',true),'verified first coach accepts invite');
    select pg_temp.ok(app.respond_to_gym_team_invitation(:'first_invite',true),'verified acceptance retry');
    select pg_temp.ok(app.current_gym_workspace() is null,'link grants no owner access');
    ${coachSetup(first, "first_profile", "Alina", 60, "'10:00','11:00'")}
    select app.save_owned_coach_starting_rate(0,6500,'EUR',true);
    ${coachSetup(second, "second_profile", "Luka", 75, "'18:00','19:00'")}
    select app.save_owned_coach_starting_rate(0,5500,'EUR',false);
    ${actor(owner, "owner_profile")}
    select pg_temp.ok(jsonb_array_length(app.current_gym_workspace()->'eligibleOffers')=2,'only exact linked gym offers are eligible');
    select pg_temp.denied(format('select app.mutate_gym_workspace(%L,%L,%L)',:'gym',gen_random_uuid(),
      (${appointment})||jsonb_build_object('selections',jsonb_build_array(jsonb_build_object('memberId',${member3},'typeId',:'first_profile_type')))),
      '40001');
    ${mutate(appointment)}
    select pg_temp.ok(jsonb_array_length(app.public_gym_workspace(:'gym')->'appointments'->0->'offers')=2,'both offers are published once');
    select pg_temp.ok(app.public_gym_workspace(:'gym')::text not like '%5500%', 'hidden coach rate withheld');
    select pg_temp.ok(app.public_gym_workspace(:'gym')::text like '%6500%', 'opt-in coach rate included');
    select pg_temp.ok(app.public_gym_workspace(:'gym')::text not like '%invite%', 'invitation data omitted');
    ${actor(outsider, "outside_profile")}
    select app.public_session_type_times(:'first_profile_slug',:'first_profile_type',:'first_profile_venue',:'target'::date)->0->>'startsAt' as first_slot \\gset
    select app.public_session_type_times(:'second_profile_slug',:'second_profile_type',:'second_profile_venue',:'target'::date)->0->>'startsAt' as second_slot \\gset
    select pg_temp.ok(:'first_slot'::timestamptz < :'second_slot'::timestamptz, 'coach hours differ');
    select pg_temp.ok((app.request_session_type(${id()},jsonb_build_object('typeId',:'first_profile_type',
      'typeRevision',1,'locationId',:'first_profile_venue','startsAt',:'first_slot'))->>'requestStatus')='pending','canonical coach request');
    ${actor(second, "second_profile")}
    select app.mutate_owned_coach_session_type(${id()},jsonb_build_object(
      'action','archive','id',:'second_profile_type','expectedRevision',1));
    select pg_temp.ok(jsonb_array_length(app.public_gym_workspace(:'gym')->'appointments'->0->'offers')=1,'archived offer disappears');
    select app.mutate_owned_coach_session_type(${id()},jsonb_build_object(
      'action','restore','id',:'second_profile_type','expectedRevision',2));
    select pg_temp.ok(jsonb_array_length(app.public_gym_workspace(:'gym')->'appointments'->0->'offers')=2,'restored offer reappears');
    select pg_temp.ok(app.respond_to_gym_team_invitation(:'second_invite',false),'coach can unlink');
    select pg_temp.ok(jsonb_array_length(app.public_gym_workspace(:'gym')->'appointments'->0->'offers')=1,'unlinked offer disappears');
    reset role;
    begin;
    -- This scratch database may only have one active public dataset.
    update app.demo_runs set catalogue_visibility='private' where id=:'dataset';
    select gen_random_uuid() other_dataset \\gset
    insert into app.demo_runs(id,slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at)
      select :'other_dataset','gym-workspace-isolation','Gym workspace isolation','active','public',schedule_anchor_date,starts_at,ends_at
      from app.demo_runs where id=:'dataset';
    insert into app.demo_run_participants(run_id,profile_id,role,status,joined_at)
      values(:'other_dataset',:'owner_profile','member','active',now());
    set local role app_runtime;
    ${actor(owner, "owner_profile")}
    select set_config('app.current_run_id',:'other_dataset',true);
    select pg_temp.ok(app.authorized_actor_context_valid(null,null,null),'valid actor in different public dataset');
    select pg_temp.ok(app.current_gym_workspace() is null,'valid actor cannot reuse previous dataset ownership');
    select pg_temp.denied(format('select app.mutate_gym_workspace(%L,%L,%L)',:'gym',gen_random_uuid(),'{"action":"venue"}'),'42501');
    select pg_temp.ok(app.public_gym_workspace(:'gym') is null,'previous dataset gym is not exposed');
    rollback;
    set role app_runtime;
    ${actor(owner, "owner_profile")}
    select app.set_owned_gym_publication(2,false);
    select pg_temp.ok(app.public_gym_workspace(:'gym') is null,'hidden gym disappears publicly');
    reset role;
    select 'PASS';
  `);
  assert.match(fixture, /PASS\s*$/);
  console.log(
    "Passed gym route backing data, class ownership and retries, exact invite consent, scoped offers and a canonical coach request.",
  );
} catch (error) {
  console.error(error.stderr?.toString() || error.message);
  process.exitCode = 1;
} finally {
  if (created) docker(["dropdb", "-U", "supabase_admin", "--force", database]);
}
