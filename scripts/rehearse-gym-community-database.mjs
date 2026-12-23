import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { LOCAL_SUPABASE_DATABASE_CONTAINER } from "./lib/local-supabase-project.mjs";

// Schema only from the retained local database. All seed, fixture and DDL writes are confined to the owned database.
const database = `mov447_gym_${randomUUID().replaceAll("-", "")}`;
assert.match(database, /^mov447_gym_[a-f0-9]{32}$/);
const docker = (args, input) =>
  execFileSync(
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
const psql = (input, owner = "postgres") =>
  docker(
    [
      "psql",
      "-X",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      owner,
      "-d",
      database,
    ],
    input,
  );
const migration = readFileSync(
  "supabase/migration-history/20261223000200/20261221000700_gym_community_applications.sql",
  "utf8",
);
const applicant = randomUUID();
const reviewer = randomUUID();
const outsider = randomUUID();
const otherDataset = randomUUID();
const data =
  "'Movement Studio','A Berlin gym offering approachable boxing, strength training and structured classes.',array['Fitness','Boxing'],'Alexanderplatz, Berlin',52.5219,13.4132,'+12025550129'";
const reason =
  "Reviewed identity, gym ownership and confirmed Berlin training location.";
const approve = randomUUID();
const suspend = randomUUID();
const reject = randomUUID();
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
  psql(schema, "supabase_admin");
  psql(`begin;\n${readFileSync("supabase/seed.sql", "utf8")}\ncommit;`);
  // The retained schema may already include MOV-447. Rehearse installation on the empty copy.
  psql(`
    select to_regclass('app.gym_community_applications') is not null as already_installed \\gset
    \\if :already_installed
    begin;
    -- This is a schema-only scratch copy. Remove the later workspace
    -- dependencies before rehearsing the earlier migration on its own.
    drop policy if exists gym_workspace_insert on app.gyms;
    drop function if exists app.respond_to_gym_team_invitation(uuid,boolean),
      app.current_gym_team_invitation(uuid),
      app.gym_invite_matches_email(text),
      app.mutate_gym_workspace(uuid,uuid,jsonb),
      app.public_gym_workspace(uuid),
      app.current_gym_workspace(),
      app.gym_workspace_classes(uuid,boolean),
      app.gym_workspace_eligible_offers(uuid),
      app.gym_workspace_venue_active(uuid,uuid);
    drop table if exists app.gym_appointment_offers, app.gym_appointments, app.gym_group_classes,
      app.gym_workspace_commands, app.gym_team_members;
    drop function app.gym_community_projection(app.gym_community_applications),
      app.current_owned_gym_application(),
      app.save_owned_gym_application(integer,text,text,text[],text,numeric,numeric,text),
      app.set_owned_gym_publication(integer,boolean),
      app.public_gym_communities(uuid,uuid,integer),
      app.gym_community_review_token(uuid,integer),
      app.staff_gym_applicant_email(uuid,uuid),
      app.staff_gym_review_queue(text,timestamptz,uuid),
      app.staff_gym_review_detail(uuid),
      app.staff_review_gym_application(uuid,integer,text,text,text,uuid);
    drop table app.gym_community_reviews, app.gym_community_applications;
    commit;
    \\endif
  `);
  psql(`begin;\n${migration}\nrollback;`);
  assert.equal(
    psql(
      "select to_regclass('app.gym_community_applications') is null;",
    ).trim(),
    "t",
  );
  psql(`begin;\n${migration}\ncommit;`);
  const output = psql(`
    insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values
      ('${applicant}','gym-applicant@fixture.test',now(),false,false),
      ('${reviewer}','gym-reviewer@fixture.test',now(),false,false),
      ('${outsider}','gym-outsider@fixture.test',now(),false,false);
    select identity_profile_id as applicant_id,identity_run_id as dataset from app.enroll_application_identity('${applicant}','Gym applicant') \\gset
    select identity_profile_id as reviewer_id from app.enroll_application_identity('${reviewer}','Gym reviewer') \\gset
    select identity_profile_id as outsider_id from app.enroll_application_identity('${outsider}','Gym outsider') \\gset
    select app.set_platform_staff(:'reviewer_id',:'dataset',0,'active','Disposable gym application reviewer.','mov447-test');
    select app.set_platform_staff(:'applicant_id',:'dataset',0,'active','Disposable gym self-review denial.','mov447-test');
    create function pg_temp.assert_true(ok boolean, description text) returns void language plpgsql as $test$
      begin if ok is distinct from true then raise exception 'Failed: %', description; end if; end $test$;
    select pg_temp.assert_true(not has_table_privilege('app_runtime','app.gym_community_applications','select'), 'runtime cannot read raw applications');
    select pg_temp.assert_true(not has_function_privilege('authenticated','app.public_gym_communities(uuid,uuid,integer)','execute'), 'browser roles cannot call app routines');
    set role app_runtime;
    select set_config('app.current_auth_user_id','${applicant}',false), set_config('app.current_profile_id',:'applicant_id',false), set_config('app.current_run_id',:'dataset',false), set_config('app.current_run_role','member',false);
    select pg_temp.assert_true(app.current_owned_gym_application() is null, 'no initial applicant row');
    select app.save_owned_gym_application(0,${data})->>'id' as gym_id \\gset
    select pg_temp.assert_true((app.save_owned_gym_application(0,${data})->>'revision')::int=1, 'same initial retry returns the saved row');
    select pg_temp.assert_true(not exists(select from app.public_gym_communities()), 'pending hidden');
    select app.staff_gym_review_detail(:'gym_id')->>'reviewToken' as pending_token \\gset
    select set_config('mov447.gym_id',:'gym_id',false),set_config('mov447.pending_token',:'pending_token',false);
    do $$ begin
      perform app.staff_review_gym_application(current_setting('mov447.gym_id')::uuid,1,current_setting('mov447.pending_token'),'approved','${reason}','${randomUUID()}');
      raise exception 'Self review unexpectedly succeeded';
    exception when insufficient_privilege then null; end $$;
    select set_config('app.current_auth_user_id','${outsider}',false), set_config('app.current_profile_id',:'outsider_id',false);
    select pg_temp.assert_true(app.current_owned_gym_application() is null, 'different applicant cannot read owner details');
    do $$ begin
      perform app.staff_gym_review_queue('pending',null,null);
      raise exception 'Ordinary account can see gym reviews';
    exception when insufficient_privilege then null; end $$;
    select set_config('app.current_auth_user_id','${reviewer}',false), set_config('app.current_profile_id',:'reviewer_id',false);
    select pg_temp.assert_true(jsonb_array_length(app.staff_gym_review_queue('pending',null,null)->'items')=1, 'staff pending queue');
    select pg_temp.assert_true(app.staff_gym_review_detail(:'gym_id')->>'email'='gym-applicant@fixture.test', 'staff verified review email');
    select pg_temp.assert_true(app.staff_review_gym_application(:'gym_id',1,:'pending_token','rejected','${reason}','${reject}')->>'currentStatus'='rejected', 'request changes');
    select set_config('app.current_auth_user_id','${applicant}',false), set_config('app.current_profile_id',:'applicant_id',false);
    select pg_temp.assert_true((app.save_owned_gym_application(2,${data})->>'revision')::int=3, 'resubmission advances revision');
    select set_config('app.current_auth_user_id','${reviewer}',false), set_config('app.current_profile_id',:'reviewer_id',false);
    do $$ begin
      perform app.staff_review_gym_application(current_setting('mov447.gym_id')::uuid,1,current_setting('mov447.pending_token'),'approved','${reason}','${randomUUID()}');
      raise exception 'Stale review unexpectedly succeeded';
    exception when serialization_failure then null; end $$;
    select app.staff_gym_review_detail(:'gym_id')->>'reviewToken' as approval_token \\gset
    select pg_temp.assert_true(app.staff_review_gym_application(:'gym_id',3,:'approval_token','approved','${reason}','${approve}')->>'currentStatus'='approved', 'approved');
    select pg_temp.assert_true((app.staff_review_gym_application(:'gym_id',3,:'approval_token','approved','${reason}','${approve}')->>'replayed')::boolean, 'exact staff retry');
    select pg_temp.assert_true(not exists(select from app.public_gym_communities()), 'approval alone remains hidden');
    select set_config('app.current_auth_user_id','${applicant}',false), set_config('app.current_profile_id',:'applicant_id',false);
    select pg_temp.assert_true((app.set_owned_gym_publication(4,true)->>'published')::boolean, 'owner publishes');
    select pg_temp.assert_true((app.set_owned_gym_publication(4,true)->>'revision')::int=5, 'repeat publication without revision churn');
    select pg_temp.assert_true((select value->>'name'='Movement Studio' and not (value ?| array['phoneNumber','profileId','decisionReason','status']) from app.public_gym_communities(:'gym_id') value), 'public fields contain no private application data');
    reset role;
    begin;
    -- The schema allows one active public dataset. Temporarily switch the catalog in this owned fixture.
    update app.demo_runs set catalogue_visibility='private' where id=:'dataset';
    insert into app.demo_runs (id,slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at)
      select '${otherDataset}','gym-isolation-check','Gym isolation check','active','public',schedule_anchor_date,starts_at,ends_at
      from app.demo_runs where id=:'dataset';
    insert into app.demo_run_participants(run_id,profile_id,role,status,joined_at)
      values('${otherDataset}',:'reviewer_id','member','active',now());
    select app.set_platform_staff(:'reviewer_id','${otherDataset}',0,'active','Reviewer for the isolated fixture catalog.','mov447-test');
    set local role app_runtime;
    select set_config('app.current_auth_user_id','${reviewer}',true),set_config('app.current_profile_id',:'reviewer_id',true),set_config('app.current_run_id','${otherDataset}',true);
    select pg_temp.assert_true(app.current_platform_staff()->>'runId'='${otherDataset}', 'staff context is valid in the other dataset');
    select pg_temp.assert_true(jsonb_array_length(app.staff_gym_review_queue('approved',null,null)->'items')=0, 'staff queue excludes other datasets');
    select pg_temp.assert_true(app.staff_gym_review_detail(:'gym_id') is null, 'staff cannot read another dataset application');
    do $$ begin
      perform app.staff_review_gym_application(current_setting('mov447.gym_id')::uuid,5,current_setting('mov447.pending_token'),'suspended','${reason}','${randomUUID()}');
      raise exception 'Cross-dataset review unexpectedly succeeded';
    exception when insufficient_privilege then null; end $$;
    select pg_temp.assert_true(not exists(select from app.public_gym_communities(:'gym_id')), 'published gym disappears from a nonpublic dataset');
    rollback;
    set role app_runtime;
    select pg_temp.assert_true(not (app.set_owned_gym_publication(5,false)->>'published')::boolean, 'owner hides');
    select pg_temp.assert_true(not exists(select from app.public_gym_communities()), 'hidden profile disappears');
    select app.set_owned_gym_publication(6,true)->>'revision';
    select set_config('app.current_auth_user_id','${reviewer}',false), set_config('app.current_profile_id',:'reviewer_id',false);
    select app.staff_gym_review_detail(:'gym_id')->>'reviewToken' as suspend_token \\gset
    select pg_temp.assert_true(app.staff_review_gym_application(:'gym_id',7,:'suspend_token','suspended','${reason}','${suspend}')->>'currentStatus'='suspended', 'staff suspends');
    select pg_temp.assert_true(not exists(select from app.public_gym_communities()), 'suspension removes public profile');
    select pg_temp.assert_true(jsonb_array_length(app.staff_gym_review_detail(:'gym_id')->'history')=3, 'immutable history contains each unique decision');
    reset role;
    select pg_temp.assert_true(not exists(select from app.coach_applications where profile_id=:'applicant_id'), 'gym approval does not grant coach state');
    select 'PASS';
  `);
  assert.match(output, /PASS\s*$/);
  console.log(
    "PASS additive migration and rollback, restricted owner and staff access, dataset isolation, rejection/resubmission, stale and exact replay, publication and suspension, public field privacy and coach separation",
  );
} catch (error) {
  console.error(error.stderr?.toString() || error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    docker(["dropdb", "-U", "supabase_admin", "--force", database]);
    console.log(`Removed owned fixture database ${database}`);
  }
}
