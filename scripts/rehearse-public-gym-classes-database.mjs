import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  assertLocalSupabaseConfiguration,
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
} from "./lib/local-supabase-project.mjs";

assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const database = "mov473_" + randomUUID().replaceAll("-", "");
const migration = readFileSync(
  "supabase/migration-history/20261223000200/20261222000200_public_gym_classes.sql",
  "utf8",
);
const signature =
  "app.public_gym_classes(date[],text[],integer,integer,timestamptz,uuid)";
const call = (filters = "array[]::date[],array[]::text[],0,null,null,null") =>
  `select coalesce(jsonb_agg(item),'[]'::jsonb) from app.public_gym_classes(${filters}) item`;
const run = (args, input) =>
  execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...args],
    {
      input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
const query = (sql) =>
  run(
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
const runtime = (sql) =>
  JSON.parse(query(`begin;set local role app_runtime;${sql};rollback;`));
const lit = (text) => `'${text.replaceAll("'", "''")}'`;
const id = () => lit(randomUUID());
let created = false;

function gym(name, status, published, discipline = "Boxing") {
  const auth = id();
  const gymId = id();
  const member = id();
  query(`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)
      values (${auth},${lit(`${randomUUID()}@fixture.test`)},now(),false,false);
    insert into app.gym_community_applications(id,run_id,profile_id,status,published,name,description,
      disciplines,location_label,latitude,longitude,phone_number)
      select ${gymId},identity_run_id,identity_profile_id,${lit(status)},${published},${lit(name)},
      'Fictional group training in Mitte, Berlin for Explore testing.',array[${lit(discipline)}],
      'Mitte, Berlin',52.52,13.4,'+12025550129' from app.enroll_application_identity(${auth},'Gym owner');
    insert into app.gym_team_members(id,gym_id,run_id,name,invite_id,invite_email,invite_expires_at)
      select ${member},id,run_id,'Name-only instructor',gen_random_uuid(),'private-invite@fixture.test',now()+interval '1 day'
      from app.gym_community_applications where id=${gymId};`);
  return { gymId, member, name };
}

function classRow(
  gym,
  title,
  starts,
  { price = 0, published = true, cancelled = false } = {},
) {
  const classId = id();
  query(`insert into app.gym_group_classes(id,gym_id,instructor_id,name,starts_at,duration_minutes,amount_cents,published,cancelled_at)
    values(${classId},${gym.gymId},${gym.member},${lit(title)},${starts},60,${price},${published},${cancelled ? "now()" : "null"});`);
  return classId.slice(1, -1);
}

try {
  const schema = run([
    "pg_dump",
    "--schema-only",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
  ]);
  run(["createdb", "-U", "supabase_admin", "-O", "postgres", database]);
  created = true;
  query(schema);
  // Repeat the forward migration even when it is already installed on localhost.
  query(
    `drop function if exists ${signature};drop index if exists app.gym_public_classes_discovery;`,
  );
  query(readFileSync("supabase/seed.sql", "utf8"));
  const publicGym = gym("Explore Combat Studio", "approved", true);
  const fitnessGym = gym("Explore Fitness Studio", "approved", true, "Fitness");
  const hidden = gym("Hidden fixture gym", "approved", false);
  const pending = gym("Pending fixture gym", "pending", false);
  const suspended = gym("Suspended fixture gym", "suspended", false);
  const inactive = gym("Inactive fixture gym", "approved", true);
  query(`update app.demo_run_participants p set status='revoked',revoked_at=now()
    from app.gym_community_applications g where g.id=${inactive.gymId} and p.profile_id=g.profile_id and p.run_id=g.run_id;`);
  const date = query(
    "select ((now() at time zone 'Europe/Berlin')::date + 5)::text;",
  );
  const berlinNight = `${lit(date + " 00:30")}::timestamp at time zone 'Europe/Berlin'`;
  const open = classRow(publicGym, "Boxing fundamentals", berlinNight);
  const paid = classRow(
    fitnessGym,
    "Movement class",
    "now()+interval '6 days'",
    { price: 1550 },
  );
  const expensive = classRow(
    fitnessGym,
    "Small group workshop",
    "now()+interval '7 days'",
    { price: 15000 },
  );
  classRow(hidden, "Hidden gym class", berlinNight);
  classRow(pending, "Pending gym class", berlinNight);
  classRow(suspended, "Suspended gym class", berlinNight);
  classRow(inactive, "Inactive owner class", berlinNight);
  classRow(publicGym, "Draft class", berlinNight, { published: false });
  classRow(publicGym, "Cancelled class", berlinNight, {
    published: false,
    cancelled: true,
  });
  classRow(publicGym, "Past class", "now()-interval '2 days'");
  query(`begin;set local role postgres;${migration}\nrollback;`);
  assert.equal(query(`select to_regprocedure('${signature}') is null`), "t");
  query(`begin;set local role postgres;${migration}\ncommit;`);
  const visible = runtime(call());
  assert.deepEqual(
    visible.map((row) => row.id),
    [open, paid, expensive],
  );
  assert.equal(visible[0].gym.name, publicGym.name);
  assert.equal(visible[0].instructor, "Name-only instructor");
  assert(!JSON.stringify(visible).includes("private-invite"));
  assert(!JSON.stringify(visible).includes("phoneNumber"));
  assert.equal(
    query(`select not has_function_privilege('authenticated','${signature}','execute')
    and not has_table_privilege('app_runtime','app.gym_group_classes','select')`),
    "t",
  );
  assert.deepEqual(
    runtime(
      call(`array[${lit(date)}::date],array['Boxing'],0,0,null,null`),
    ).map((row) => row.id),
    [open],
  );
  assert.deepEqual(
    runtime(call("array[]::date[],array['Fitness'],1500,1600,null,null")).map(
      (row) => row.id,
    ),
    [paid],
  );
  assert.deepEqual(
    runtime(call("array[]::date[],array['Fitness'],10001,null,null,null")).map(
      (row) => row.id,
    ),
    [expensive],
  );
  assert.deepEqual(
    runtime(call("array[]::date[],array['Muay Thai'],0,null,null,null")),
    [],
  );

  const overflow = gym(
    "Explore Wrestling Studio",
    "approved",
    true,
    "Wrestling",
  );
  for (const host of [publicGym, fitnessGym, overflow]) {
    query(`insert into app.gym_group_classes(id,gym_id,instructor_id,name,starts_at,duration_minutes,amount_cents,published)
      select gen_random_uuid(),${host.gymId},${host.member},'Paged class '||n,now()+interval '10 days',60,0,true
      from generate_series(1,40) n;`);
  }
  const first = runtime(call());
  assert.equal(first.length, 101);
  const cursor = first[99];
  const second = runtime(
    call(
      `array[]::date[],array[]::text[],0,null,${lit(cursor.startsAt)}::timestamptz,${lit(cursor.id)}::uuid`,
    ),
  );
  assert.equal(second[0].id, first[100].id);
  assert.equal(
    new Set([...first.slice(0, 100), ...second].map((row) => row.id)).size,
    123,
  );
  console.log(
    "PASS gym class visibility, Berlin date, category and price filters, runtime privacy, and tied-date pagination",
  );
} finally {
  if (created) run(["dropdb", "-U", "supabase_admin", database]);
}
