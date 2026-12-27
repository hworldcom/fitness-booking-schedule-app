// Read the local schema and write only to the uniquely named scratch database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import {
  assertLocalSupabaseConfiguration,
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
} from "./lib/local-supabase-project.mjs";

assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const database = `mov498_catalog_${randomUUID().replaceAll("-", "")}`;
const migrationName = "20261226000500_gym_managed_appointment_catalog.sql";
const fresh = process.argv.includes("--fresh");
const slots = process.argv.includes("--slots");
const migration = readFileSync(`supabase/migrations/${migrationName}`, "utf8");
const ownerAuth = randomUUID();
const coachAuth = randomUUID();
const visitorAuth = randomUUID();
const gym = randomUUID();
const otherGym = randomUUID();
const member = randomUUID();
const otherMember = randomUUID();
const oldAppointment = randomUUID();
const appointment = randomUUID();
const command = randomUUID();

function docker(args, input) {
  return execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...args],
    {
      input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
}

function query(sql) {
  return docker(
    [
      "psql",
      "-XqAt",
      "-U",
      "supabase_admin",
      "-d",
      database,
      "-v",
      "ON_ERROR_STOP=1",
    ],
    sql,
  ).trim();
}

function actor(auth, profile) {
  return `select set_config('app.current_auth_user_id','${auth}',false),
    set_config('app.current_profile_id',:'${profile}',false),
    set_config('app.current_run_id',:'dataset',false),
    set_config('app.current_run_role','member',false);`;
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
  query(schema);
  if (fresh) {
    query("drop schema app cascade;");
    for (const filename of readdirSync("supabase/migrations").sort()) {
      if (filename.endsWith(".sql") && filename < migrationName)
        query(readFileSync(`supabase/migrations/${filename}`, "utf8"));
    }
  }
  assert.equal(
    query("select to_regclass('app.gym_managed_appointments') is null;"),
    "t",
    "Use --fresh after the migration is installed on localhost.",
  );
  query(readFileSync("supabase/seed.sql", "utf8"));
  query(`
    insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)
      values ('${ownerAuth}','owner-mov498@fixture.test',now(),false,false),
        ('${coachAuth}','coach-mov498@fixture.test',now(),false,false),
        ('${visitorAuth}','visitor-mov498@fixture.test',now(),false,false);
    select identity_profile_id owner_id, identity_run_id dataset
      from app.enroll_application_identity('${ownerAuth}','Fixture gym owner') \\gset
    select identity_profile_id coach_id
      from app.enroll_application_identity('${coachAuth}','Fixture linked coach') \\gset
    select identity_profile_id visitor_id
      from app.enroll_application_identity('${visitorAuth}','Fixture other owner') \\gset
    insert into app.gym_community_applications(id,run_id,profile_id,status,published,name,
      description,disciplines,location_label,latitude,longitude,phone_number)
      values ('${gym}',:'dataset',:'owner_id','approved',true,'Fixture managed gym',
          'A disposable gym used to verify gym-managed appointment setup.',array['Boxing'],
          'Berlin',52.52,13.4,'+12025550129'),
        ('${otherGym}',:'dataset',:'visitor_id','approved',true,'Fixture other gym',
          'A second disposable gym used to verify independent workspace access.',array['Boxing'],
          'Berlin',52.52,13.4,'+12025550130');
    insert into app.gym_appointments(id,gym_id,name,description)
      values ('${oldAppointment}','${gym}','Legacy appointment','Retained linked-offer draft');
    set role app_runtime;
    ${actor(ownerAuth, "owner_id")}
    select app.mutate_gym_workspace('${gym}',gen_random_uuid(),
      jsonb_build_object('action','add-team','id','${member}','name','Fixture linked coach'));
    select app.mutate_gym_workspace('${gym}',gen_random_uuid(),
      jsonb_build_object('action','invite','id','${member}','revision',1,'email','coach-mov498@fixture.test'));
    select value->>'invitationId' coach_invite
      from jsonb_array_elements(app.current_gym_workspace()->'team')
      where value->>'id' = '${member}' \\gset
    ${actor(coachAuth, "coach_id")}
    select app.respond_to_gym_team_invitation(:'coach_invite',true);
    ${actor(visitorAuth, "visitor_id")}
    select app.mutate_gym_workspace('${otherGym}',gen_random_uuid(),
      jsonb_build_object('action','add-team','id','${otherMember}','name','Other gym coach'));
    reset role;
  `);
  query(`begin; ${migration} rollback;`);
  assert.equal(
    query("select to_regclass('app.gym_managed_appointments') is null;"),
    "t",
  );
  query(migration);
  if (slots) {
    query(
      readFileSync(
        "supabase/migrations/20261226000600_gym_managed_appointment_slots.sql",
        "utf8",
      ),
    );
  }
  const output = query(`
    create function pg_temp.ok(value boolean, label text) returns void language plpgsql as $$
    begin if value is distinct from true then raise exception '%', label; end if; end $$;
    create function pg_temp.reject(command text, expected text) returns void language plpgsql as $$
    begin
      execute command;
      raise exception 'Expected SQLSTATE %', expected;
    exception when others then
      if sqlstate <> expected then raise; end if;
    end $$;
    select profile_id as owner_id, run_id as dataset
      from app.gym_community_applications where id = '${gym}' \\gset
    select profile_id as visitor_id
      from app.gym_community_applications where id = '${otherGym}' \\gset
    select linked_profile_id as coach_id from app.gym_team_members where id = '${member}' \\gset
    select pg_temp.ok(not has_table_privilege('app_runtime','app.gym_managed_appointments','SELECT'),
      'runtime can only use the appointment functions');
    select pg_temp.ok(not has_function_privilege('authenticated',
      'app.save_owned_gym_managed_appointment(uuid,uuid,jsonb)','EXECUTE'),
      'browser account cannot call the appointment mutation');
    select jsonb_build_object('action','save','id','${appointment}','revision',0,'memberId','${member}',
      'name','Gym Personal Training','description','Book with our trainer in Berlin.',
      'durationMinutes',45,'amountCents',6000,'published',false,
      'weeklyWindows','[{"weekday":6,"startMinute":540,"endMinute":720}]'::jsonb,
      'dateOverrides',jsonb_build_array(jsonb_build_object(
        'date',(now() at time zone 'Europe/Berlin')::date + 5,'windows','[]'::jsonb))) appointment_payload \\gset
    set role app_runtime;
    ${actor(visitorAuth, "visitor_id")}
    select pg_temp.ok(app.current_owned_gym_managed_appointments('${gym}') is null,'other owner cannot read');
    select pg_temp.reject(format('select app.save_owned_gym_managed_appointment(%L,%L,%L)',
      '${gym}',gen_random_uuid(),:'appointment_payload'),'42501');
    ${actor(coachAuth, "coach_id")}
    select pg_temp.ok(app.current_owned_gym_managed_appointments('${gym}') is null,'coach linkage grants no owner access');
    ${actor(ownerAuth, "owner_id")}
    select pg_temp.ok(app.current_owned_gym_managed_appointments('${gym}') = '[]'::jsonb,'empty gym is verified');
    select pg_temp.reject(format('select app.save_owned_gym_managed_appointment(%L,%L,%L)',
      '${gym}',gen_random_uuid(),(:'appointment_payload'::jsonb || jsonb_build_object('memberId','${otherMember}'))),
      '22023');
    select pg_temp.reject(format('select app.save_owned_gym_managed_appointment(%L,%L,%L)',
      '${gym}',gen_random_uuid(),(:'appointment_payload'::jsonb || '{"weeklyWindows":[
        {"weekday":6,"startMinute":540,"endMinute":720},{"weekday":6,"startMinute":570,"endMinute":690}
      ]}'::jsonb)),'23514');
    select pg_temp.reject(format('select app.save_owned_gym_managed_appointment(%L,%L,%L)',
      '${gym}',gen_random_uuid(),(:'appointment_payload'::jsonb || '{"dateOverrides":[
        {"date":"2027-02-30","windows":[]}
      ]}'::jsonb)),'23514');
    select app.save_owned_gym_managed_appointment('${gym}','${command}',:'appointment_payload');
    select app.save_owned_gym_managed_appointment('${gym}','${command}',:'appointment_payload');
    select pg_temp.reject(format('select app.save_owned_gym_managed_appointment(%L,%L,%L)',
      '${gym}','${command}',(:'appointment_payload'::jsonb || '{"amountCents":5500}'::jsonb)),'40001');
    select pg_temp.ok((app.current_owned_gym_managed_appointments('${gym}')->0) @>
      '{"revision":1,"durationMinutes":45,"amountCents":6000,"assignmentActive":true,"published":false}',
      'gym-owned terms and assignment round trip');
    select app.save_owned_gym_managed_appointment('${gym}',gen_random_uuid(),
      :'appointment_payload'::jsonb || '{"revision":1,"published":true,"amountCents":6250}');
    select pg_temp.reject(format('select app.save_owned_gym_managed_appointment(%L,%L,%L)',
      '${gym}',gen_random_uuid(),(:'appointment_payload'::jsonb || '{"revision":1}'::jsonb)),'40001');
    select pg_temp.ok((app.current_owned_gym_managed_appointments('${gym}')->0) @>
      '{"revision":2,"amountCents":6250,"published":true}',
      'edit advances the revision and persists the new rate');
    select pg_temp.ok(app.current_gym_workspace()->'appointments'->0->>'id' = '${oldAppointment}',
      'the original linked appointment remains available to the owner');
    select app.mutate_gym_workspace('${gym}',gen_random_uuid(),
      jsonb_build_object('action','clear-link','id','${member}','revision',
        (select (value->>'revision')::int from jsonb_array_elements(app.current_gym_workspace()->'team')
          where value->>'id' = '${member}')));
    select pg_temp.ok((app.current_owned_gym_managed_appointments('${gym}')->0) @>
      '{"revision":2,"assignmentActive":false}', 'unlinking invalidates the assignment');
    select app.save_owned_gym_managed_appointment('${gym}',gen_random_uuid(),
      jsonb_build_object('action','hide','id','${appointment}','revision',2));
    select pg_temp.ok((app.current_owned_gym_managed_appointments('${gym}')->0) @>
      '{"revision":3,"published":false}', 'owner can hide an offering with a stale coach assignment');
    reset role;
    ${
      slots
        ? `
      select pg_temp.ok(not has_function_privilege('app_runtime',
        'app.gym_managed_appointment_candidate_times(app.gym_managed_appointments,date,timestamptz)','EXECUTE'),
        'raw slot candidates are internal');
      select pg_temp.ok((select count(*) = 10
        from app.gym_managed_appointments a,
        lateral app.gym_managed_appointment_candidate_times(a,date '2027-01-02','2027-01-02 07:00+00')
        where a.id = '${appointment}'), '45-minute slots fit a three-hour Saturday window on quarter hours');
      select pg_temp.ok((select count(*) = 9
        from app.gym_managed_appointments a,
        lateral app.gym_managed_appointment_candidate_times(a,date '2027-01-02','2027-01-02 08:00+00')
        where a.id = '${appointment}'), 'a start at the reference time is excluded');
      select pg_temp.ok((select count(*) = 0
        from app.gym_managed_appointments a,
        lateral app.gym_managed_appointment_candidate_times(a,date '2027-01-02','2026-12-01 09:00+00')
        where a.id = '${appointment}'), 'a day beyond the booking horizon is excluded');
      with fixture as (
        select jsonb_populate_record(a, '{"date_overrides":[
          {"date":"2027-01-02","windows":[]},
          {"date":"2027-01-09","windows":[{"startMinute":630,"endMinute":690}]},
          {"date":"2027-03-28","windows":[{"startMinute":60,"endMinute":240}]},
          {"date":"2027-10-31","windows":[{"startMinute":60,"endMinute":240}]}
        ]}'::jsonb) data from app.gym_managed_appointments a where id = '${appointment}'
      )
      select pg_temp.ok(
        (select count(*) from app.gym_managed_appointment_candidate_times(data,date '2027-01-02','2027-01-01 12:00+00')) = 0 and
        (select count(*) from app.gym_managed_appointment_candidate_times(data,date '2027-01-09','2027-01-01 12:00+00')) = 2 and
        (select count(*) from app.gym_managed_appointment_candidate_times(data,date '2027-03-28','2027-03-27 12:00+00')) = 3 and
        (select count(*) from app.gym_managed_appointment_candidate_times(data,date '2027-10-31','2027-10-30 12:00+00')) = 3,
        'whole-date overrides replace weekly hours and Berlin clock changes offer only unambiguous exact-duration slots')
      from fixture;
    `
        : ""
    }
    select 'PASS';
  `);
  assert.ok(output.endsWith("PASS"));
  console.log(
    `PASS ${fresh ? "fresh migration chain" : "populated rehearsal upgrade"} with rollback, roster ownership, validation, exact retry, stale edit, unlinking and legacy preservation`,
  );
  if (slots)
    console.log(
      "PASS quarter-hour ranges, override replacement, 30-day horizon and Berlin daylight-saving boundaries",
    );
} finally {
  if (created) docker(["dropdb", "-U", "supabase_admin", "--force", database]);
}
