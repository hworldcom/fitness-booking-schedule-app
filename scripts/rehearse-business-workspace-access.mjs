import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  activeDirectory,
  archiveDirectory,
  baselineFile,
  readArchivedMigrations,
} from "./lib/migration-history.mjs";

const root = process.cwd();
const workdir = mkdtempSync(path.join(tmpdir(), "mov484-workspaces-"));
const tag = randomUUID().replaceAll("-", "").slice(0, 12);
const project = `mov484-workspaces-${tag}`;
const container = `supabase_db_${project}`;
const migration = "20261224000100_business_workspace_access.sql";
const excluded =
  "gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor";
const literal = (text) => "'" + text.replaceAll("'", "''") + "'";
const id = () => literal(randomUUID());
const supabase = path.join(root, "node_modules/.bin/supabase");
const commandOptions = {
  encoding: "utf8",
  stdio: ["pipe", "pipe", "pipe"],
  timeout: 240_000,
  maxBuffer: 64 * 1024 * 1024,
};

function command(file, args, input, cwd = root) {
  return execFileSync(file, args, { ...commandOptions, input, cwd });
}

function psql(database) {
  return [
    "exec",
    "-i",
    container,
    "psql",
    "-XqAt",
    "-U",
    "postgres",
    "-d",
    database,
    "-v",
    "ON_ERROR_STOP=1",
  ];
}

const query = (db, text) => command("docker", psql(db), text).trim();
const json = (db, text) => JSON.parse(query(db, text));
const runSupabase = (args) =>
  command(supabase, [...args, "--workdir", workdir], undefined, workdir);

function apply(db, directory, files) {
  const statements = files.map((name) => {
    const sql = readFileSync(path.join(directory, name), "utf8");
    const version = literal(name.slice(0, 14));
    return `begin;\n${sql}\ninsert into supabase_migrations.schema_migrations(version)
      values (${version});\ncommit;`;
  });
  query(db, statements.join("\n"));
}

function actor(person, sql) {
  return `begin;
    set local role app_runtime;
    do $$ begin
      perform set_config('app.current_auth_user_id',${person.auth},true),
        set_config('app.current_profile_id',${literal(person.profile)},true),
        set_config('app.current_run_id',${literal(person.run)},true),
        set_config('app.current_run_role','member',true);
    end $$;
    ${sql};
    commit;`;
}

function enroll(db, name) {
  const auth = id();
  query(
    db,
    `insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)
    values (${auth},${auth}::text || '@fixture.test',now(),false,false);`,
  );
  return {
    auth,
    ...json(
      db,
      `select jsonb_build_object('profile',identity_profile_id,'run',identity_run_id)
      from app.enroll_application_identity(${auth},${literal(name)});`,
    ),
  };
}

function gym(db, owner, name) {
  const gymId = id();
  const member = id();
  const otherMember = id();
  query(
    db,
    `insert into app.gym_community_applications
    (id,run_id,profile_id,status,published,name,description,disciplines,location_label,latitude,longitude,phone_number)
    values (${gymId},${literal(owner.run)},${literal(owner.profile)},'approved',true,${literal(name)},
      'Disposable gym for the workspace access rehearsal.',array['Boxing'],'Berlin',52.52,13.4,'+12025550129');`,
  );
  query(
    db,
    actor(
      owner,
      `select app.mutate_gym_workspace(${gymId},${id()},
      jsonb_build_object('action','add-team','id',${member}::uuid,'name','Assigned Instructor'));
    select app.mutate_gym_workspace(${gymId},${id()},
      jsonb_build_object('action','add-team','id',${otherMember}::uuid,'name','Other Instructor'))`,
    ),
  );
  return { gymId, owner, member, otherMember };
}

function link(db, workspace, person, revision) {
  query(
    db,
    actor(
      workspace.owner,
      `select app.mutate_gym_workspace(${workspace.gymId},${id()},
    jsonb_build_object('action','invite','id',${workspace.member}::uuid,
      'revision',${revision},'email',${person.auth}::text || '@fixture.test'))`,
    ),
  );
  const token = literal(
    query(
      db,
      `select invite_id from app.gym_team_members where id=${workspace.member};`,
    ),
  );
  assert.equal(
    query(
      db,
      actor(person, `select app.respond_to_gym_team_invitation(${token},true)`),
    ),
    "t",
  );
  return token;
}

function classFixture(
  db,
  gym,
  member,
  kind,
  name,
  hours,
  published,
  cancelled = false,
) {
  const classId = id();
  query(
    db,
    `insert into app.gym_group_classes
    (id,gym_id,instructor_id,kind,name,starts_at,duration_minutes,amount_cents,published,cancelled_at)
    values (${classId},${gym},${member},${literal(kind)},${literal(name)},
      now() + make_interval(hours => ${hours}),60,1800,${published},${cancelled ? "now()" : "null"});`,
  );
  return classId;
}

function grant(workspace, request, member, revision, enabled) {
  return `select app.set_gym_instructor_class_access(${workspace.gymId},${request},${member},${revision},${enabled})`;
}

function concurrent(db, sql) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", psql(db), {
      stdio: ["pipe", "ignore", "pipe"],
    });
    let errors = "";
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(errors)),
    );
    child.stdin.end(sql);
  });
}

async function exercise(db, upgrade) {
  query(
    db,
    `insert into app.demo_runs
    (id,slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at)
    values (${id()},'owned-workspace-fixtures','Workspace fixture dataset','active','public',
      current_date,now()-interval '1 day',now()+interval '30 days');`,
  );
  const firstOwner = enroll(db, "First Gym Owner");
  const secondOwner = enroll(db, "Second Gym Owner");
  const instructor = enroll(db, "Assigned Instructor");
  const customer = enroll(db, "Ordinary Customer");
  const first = gym(db, firstOwner, "First Workspace Gym");
  const second = gym(db, secondOwner, "Second Workspace Gym");
  const token = link(db, first, instructor, 1);
  link(db, second, instructor, 1);
  const firstClass = classFixture(
    db,
    first.gymId,
    first.member,
    "class",
    "Assigned technique",
    24,
    true,
  );
  classFixture(
    db,
    first.gymId,
    first.otherMember,
    "class",
    "Other instructor",
    25,
    true,
  );
  classFixture(
    db,
    first.gymId,
    first.member,
    "event",
    "Assigned event",
    26,
    true,
  );
  classFixture(
    db,
    first.gymId,
    first.member,
    "class",
    "Cancelled class",
    27,
    false,
    true,
  );
  classFixture(
    db,
    second.gymId,
    second.member,
    "class",
    "Unpublished class",
    28,
    false,
  );

  if (upgrade) {
    const retainedTeam = `select jsonb_agg(to_jsonb(m) - 'assigned_class_access' order by id)
      from app.gym_team_members m;`;
    const before = query(db, retainedTeam);
    const forward = readFileSync(path.join(activeDirectory, migration), "utf8");
    query(
      db,
      `begin;\n${forward}\ninsert into supabase_migrations.schema_migrations
      values ('20261224000100');\nrollback;`,
    );
    assert.equal(
      query(
        db,
        "select to_regprocedure('app.current_gym_workspace_entries(uuid)') is null;",
      ),
      "t",
    );
    assert.equal(
      query(
        db,
        "select count(*) from supabase_migrations.schema_migrations where version='20261224000100';",
      ),
      "0",
    );
    assert.equal(query(db, retainedTeam), before);
    apply(db, activeDirectory, [migration]);
    assert.equal(query(db, retainedTeam), before);
  }

  const directory = (person, after = "null") =>
    json(
      db,
      actor(
        person,
        `select
    coalesce(jsonb_agg(to_jsonb(g) order by g.gym_id),'[]'::jsonb)
    from app.current_gym_workspace_entries(${after}) g`,
      ),
    );
  const assigned = (gymId) =>
    json(
      db,
      actor(
        instructor,
        `select coalesce(app.current_assigned_gym_classes(${gymId}),'null'::jsonb)`,
      ),
    );

  assert.deepEqual(directory(customer), []);
  assert.deepEqual(directory(instructor), []);
  assert.equal(directory(firstOwner)[0].workspace_role, "owner");
  assert.equal(assigned(first.gymId), null);
  assert.throws(
    () =>
      query(db, actor(secondOwner, grant(first, id(), first.member, 3, true))),
    /gym workspace unavailable/,
  );
  assert.throws(
    () =>
      query(db, actor(instructor, grant(first, id(), first.member, 3, true))),
    /gym workspace unavailable/,
  );
  assert.throws(
    () =>
      query(
        db,
        actor(firstOwner, grant(first, id(), first.otherMember, 1, true)),
      ),
    /gym team entry changed/,
  );
  assert.throws(
    () =>
      query(
        db,
        "set role app_runtime; select * from app.current_gym_workspace_entries(null);",
      ),
    /gym workspace unavailable/,
  );
  assert.throws(
    () => query(db, actor(instructor, "select * from app.gym_team_members")),
    /permission denied/,
  );
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.equal(
      query(
        db,
        `select has_function_privilege('${role}',
      'app.current_assigned_gym_classes(uuid)','execute');`,
      ),
      "f",
    );
  }

  const firstCommand = id();
  const enableFirst = grant(first, firstCommand, first.member, 3, true);
  query(db, actor(firstOwner, enableFirst));
  query(db, actor(firstOwner, enableFirst));
  assert.throws(
    () =>
      query(
        db,
        actor(firstOwner, grant(first, firstCommand, first.member, 3, false)),
      ),
    /gym command changed/,
  );
  const race = await Promise.allSettled([
    concurrent(
      db,
      actor(secondOwner, grant(second, id(), second.member, 3, true)),
    ),
    concurrent(
      db,
      actor(secondOwner, grant(second, id(), second.member, 3, true)),
    ),
  ]);
  assert.equal(
    race.filter((outcome) => outcome.status === "fulfilled").length,
    1,
  );
  assert.match(
    race.find((outcome) => outcome.status === "rejected")?.reason.message ?? "",
    /gym team entry changed/,
  );

  const entries = directory(instructor);
  assert.equal(entries.length, 2);
  assert.deepEqual(
    entries.map((entry) => entry.workspace_role),
    ["instructor", "instructor"],
  );
  assert.deepEqual(directory(instructor, literal(entries[0].gym_id)), [
    entries[1],
  ]);
  assert.deepEqual(
    assigned(first.gymId).classes.map(({ name, status }) => [name, status]),
    [
      ["Assigned technique", "published"],
      ["Cancelled class", "cancelled"],
    ],
  );
  assert.deepEqual(Object.keys(assigned(first.gymId).classes[0]).sort(), [
    "durationMinutes",
    "id",
    "name",
    "startsAt",
    "status",
  ]);
  assert.deepEqual(
    assigned(second.gymId).classes.map(({ name, status }) => [name, status]),
    [["Unpublished class", "unpublished"]],
  );
  assert.equal(assigned(id()), null);
  assert.equal(
    query(db, actor(instructor, "select app.current_gym_workspace() is null")),
    "t",
  );
  assert.equal(
    query(
      db,
      actor(firstOwner, "select app.current_gym_workspace() is not null"),
    ),
    "t",
  );

  query(
    db,
    `update app.gym_group_classes set instructor_id=${first.otherMember} where id=${firstClass};`,
  );
  assert.deepEqual(
    assigned(first.gymId).classes.map(({ name }) => name),
    ["Cancelled class"],
  );
  query(db, actor(firstOwner, grant(first, id(), first.member, 4, false)));
  query(db, actor(firstOwner, enableFirst));
  assert.equal(assigned(first.gymId), null);
  assert.equal(directory(instructor).length, 1);
  query(db, actor(firstOwner, grant(first, id(), first.member, 5, true)));
  assert.notEqual(assigned(first.gymId), null);
  assert.equal(
    query(
      db,
      actor(
        instructor,
        `select app.respond_to_gym_team_invitation(${token},false)`,
      ),
    ),
    "t",
  );
  assert.equal(assigned(first.gymId), null);
  link(db, first, instructor, 7);
  assert.equal(assigned(first.gymId), null);
  assert.equal(directory(instructor).length, 1);

  query(
    db,
    `update app.demo_run_participants set status='revoked', revoked_at=now()
    where profile_id=${literal(instructor.profile)} and run_id=${literal(instructor.run)};`,
  );
  assert.throws(
    () =>
      query(
        db,
        actor(
          instructor,
          `select app.current_assigned_gym_classes(${second.gymId})`,
        ),
      ),
    /gym workspace unavailable/,
  );
  console.log(
    `PASS ${upgrade ? "archived upgrade and rollback" : "fresh baseline"}: directory, authorized classes, grant/retry/race, and revocation`,
  );
}

try {
  const supabaseDirectory = path.join(workdir, "supabase");
  mkdirSync(supabaseDirectory);
  writeFileSync(
    path.join(supabaseDirectory, "config.toml"),
    `project_id = "${project}"
[api]
port = 56471
[db]
port = 56472
shadow_port = 56470
major_version = 17
[db.seed]
enabled = false
`,
  );
  const started = runSupabase(["start", "--exclude", excluded]);
  const runningContainers = command("docker", [
    "ps",
    "--filter",
    `label=com.supabase.cli.project=${project}`,
    "--format",
    "{{.Names}}",
  ])
    .trim()
    .split("\n");
  assert.ok(
    runningContainers.includes(container),
    `Owned database did not start: ${started
      .split("\n")
      .filter((line) =>
        /already running|not running|started|project/i.test(line),
      )
      .join(" ")}`,
  );
  const infrastructure = command("docker", [
    "exec",
    container,
    "pg_dump",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
    "--schema-only",
  ]);
  for (const db of ["mov484_fresh", "mov484_upgrade"]) {
    command("docker", [
      "exec",
      container,
      "createdb",
      "-U",
      "supabase_admin",
      "-O",
      "postgres",
      db,
    ]);
    const restore = psql(db);
    restore[restore.indexOf("-U") + 1] = "supabase_admin";
    command("docker", restore, infrastructure);
    query(
      db,
      "create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key);",
    );
  }
  apply("mov484_fresh", activeDirectory, [baselineFile, migration]);
  await exercise("mov484_fresh", false);
  apply("mov484_upgrade", archiveDirectory, readArchivedMigrations().files);
  await exercise("mov484_upgrade", true);
} finally {
  try {
    runSupabase(["stop", "--project-id", project, "--no-backup"]);
    rmSync(workdir, { recursive: true, force: true });
  } catch {
    console.error(
      `Could not stop owned test project ${project}. Its config remains at ${workdir}.`,
    );
    process.exitCode = 1;
  }
}
