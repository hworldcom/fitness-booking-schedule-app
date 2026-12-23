import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  assertLocalSupabaseConfiguration,
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
} from "./lib/local-supabase-project.mjs";

assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const database = "mov471_" + randomUUID().replaceAll("-", "");
const migration = readFileSync(
  "supabase/migration-history/20261223000200/20261222000100_gym_class_reservations.sql",
  "utf8",
);
const psql = [
  "exec",
  "-i",
  container,
  "psql",
  "-XqAt",
  "-U",
  "supabase_admin",
  "-d",
  database,
  "-v",
  "ON_ERROR_STOP=1",
];
const run = (args, input) =>
  execFileSync("docker", args, {
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
const query = (sql) => run(psql, sql).trim();
const json = (sql) => JSON.parse(query(sql));
const value = (text) => `'${text.replaceAll("'", "''")}'`;
const newid = () => value(randomUUID());
const classId = newid();
const instructorId = newid();
let created = false;

function actor(profile, sql, tail = "") {
  return `begin; set local role app_runtime;
    do $$begin perform set_config('app.current_auth_user_id',${profile.auth},true),
      set_config('app.current_profile_id',${value(profile.id)},true),set_config('app.current_run_id',${value(profile.run)},true),
      set_config('app.current_run_role','member',true);end$$;
    ${sql}; ${tail} commit;`;
}

function concurrent(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", psql, { stdio: ["pipe", "pipe", "pipe"] });
    let output = "",
      errors = "";
    child.stdout.on("data", (value) => {
      output += value;
    });
    child.stderr.on("data", (value) => {
      errors += value;
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve(output.trim()) : reject(Error(errors)),
    );
    child.stdin.end(sql);
  });
}

try {
  const schema = run([
    "exec",
    container,
    "pg_dump",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
    "--schema-only",
  ]);
  run([
    "exec",
    container,
    "createdb",
    "-U",
    "supabase_admin",
    "-O",
    "postgres",
    database,
  ]);
  created = true;
  query(schema);
  query(readFileSync("supabase/seed.sql", "utf8"));
  assert.equal(
    query("select to_regclass('app.gym_class_reservations') is null;"),
    "t",
  );
  const [owner, first, second] = [
    "Gym Owner",
    "First Member",
    "Second Member",
  ].map((name, index) => {
    const auth = newid();
    query(`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)
      values (${auth},'mov471-${index}@fixture.test',now(),false,false);`);
    return {
      auth,
      ...json(`select jsonb_build_object('id',identity_profile_id,'run',identity_run_id)
      from app.enroll_application_identity(${auth},${value(name)});`),
    };
  });
  const gym = value(
    query(
      actor(
        owner,
        `select app.save_owned_gym_application(0,'MOV-471 Test Gym',
    'An isolated Berlin gym for instant class reservations.',array['Boxing'],'Berlin-Mitte',52.52,13.4,'+12025550129')->>'id'`,
      ),
    ),
  );
  query(
    `update app.gym_community_applications set status='approved' where id=${gym};`,
  );
  const date = query(
    "select ((now() at time zone 'Europe/Berlin')::date + 5)::text;",
  );
  const fields = `'id',${classId},'action','class','name','Boxing fundamentals','instructorId',${instructorId},
    'durationMinutes',60,'amountCents',0,'localStart',${value(date + "T18:00")},'published',true`;
  query(
    actor(
      owner,
      `select app.set_owned_gym_publication(1,true);
    select app.mutate_gym_workspace(${gym},${newid()},jsonb_build_object('action','add-team','id',${instructorId},'name','Name-only instructor'));
    select app.mutate_gym_workspace(${gym},${newid()},jsonb_build_object(${fields},'revision',0))`,
    ),
  );
  const old = json(`select app.public_gym_workspace(${gym});`);
  assert.equal(old.classes[0].name, "Boxing fundamentals");
  query(`begin;set local role postgres;${migration}\nrollback;`);
  assert.equal(
    query("select to_regclass('app.gym_class_reservations') is null;"),
    "t",
  );
  query(`begin;set local role postgres;${migration}\ncommit;`);
  const initial = json(`select app.public_gym_workspace(${gym});`).classes[0];
  assert.equal(initial.capacity, 12);
  assert.equal(initial.startsAt, old.classes[0].startsAt);
  assert.equal(initial.instructor, old.classes[0].instructor);
  assert.equal(
    query(`select not has_table_privilege('app_runtime','app.gym_class_reservations','select')
    and not has_function_privilege('anon','app.change_gym_class_reservation(uuid,uuid,uuid,text,integer,uuid)','execute');`),
    "t",
  );
  const edit = newid();
  const capacityChange = `select app.mutate_owned_gym_class(${gym},${edit},jsonb_build_object(${fields},'revision',1,'capacity',1))`;
  query(actor(owner, capacityChange));
  query(actor(owner, capacityChange));
  const reservation = [newid(), newid()];
  let revision = 2;
  const submit = (requested, intent = "reserve", prior = "null") =>
    `select app.change_gym_class_reservation(${gym},${classId},${requested},'${intent}',${revision},${prior})`;
  assert.equal(query(actor(owner, submit(newid()))), "unavailable");
  assert.equal(
    query(actor({ ...first, run: randomUUID() }, submit(newid()))),
    "unavailable",
  );
  assert.equal(
    query(
      actor(
        first,
        `select app.owned_gym_class_roster(${gym},${classId}) is null`,
      ),
    ),
    "t",
  );
  const results = await Promise.all(
    [first, second].map((member, index) =>
      concurrent(
        actor(member, submit(reservation[index]), "select pg_sleep(0.35);"),
      ),
    ),
  );
  assert.deepEqual([...results].sort(), ["full", "reserved"]);
  const winner = results.indexOf("reserved");
  const attendee = [first, second][winner];
  const other = [first, second][1 - winner];
  const ticket = reservation[winner];
  assert.equal(query(actor(attendee, submit(ticket))), "reserved");
  assert.equal(query(actor(other, submit(ticket, "cancel"))), "unavailable");
  const roster = json(
    actor(owner, `select app.owned_gym_class_roster(${gym},${classId})`),
  );
  assert.deepEqual(
    roster.map((row) => row.name),
    [winner === 0 ? "First Member" : "Second Member"],
  );
  const guest = json(`select app.gym_class_booking_detail(${gym},${classId});`);
  assert.equal(guest.reservation, null);
  assert.equal(guest.spotsLeft, 0);
  assert.throws(
    () =>
      query(
        actor(
          owner,
          `select app.mutate_gym_workspace(${gym},${newid()},
    jsonb_build_object(${fields.replace("'amountCents',0", "'amountCents',100")},'revision',2))`,
        ),
      ),
    /existing reservations protect this class/,
  );
  assert.equal(query(actor(attendee, submit(ticket, "cancel"))), "cancelled");
  assert.equal(query(actor(attendee, submit(ticket))), "cancelled");
  assert.equal(query(actor(attendee, submit(newid()))), "changed");
  const privateFields = fields
    .replace("Boxing fundamentals", "Unpublished draft")
    .replace("'published',true", "'published',false");
  query(
    actor(
      owner,
      `select app.mutate_gym_workspace(${gym},${newid()},jsonb_build_object(${privateFields},'revision',${revision}))`,
    ),
  );
  revision++;
  const privateDetail = json(
    actor(attendee, `select app.gym_class_booking_detail(${gym},${classId})`),
  );
  assert.equal(privateDetail.name, "Boxing fundamentals");
  assert.equal(privateDetail.isPublic, false);
  assert.equal(
    query(
      actor(
        other,
        `select app.gym_class_booking_detail(${gym},${classId}) is null`,
      ),
    ),
    "t",
  );
  query(
    actor(
      owner,
      `select app.mutate_gym_workspace(${gym},${newid()},jsonb_build_object(${fields},'revision',${revision}))`,
    ),
  );
  revision++;
  assert.equal(
    query(actor(other, submit(reservation[1 - winner]))),
    "reserved",
  );
  query(
    `update app.gym_community_applications set published=false where id=${gym};`,
  );
  assert.equal(
    query(`select app.gym_class_booking_detail(${gym},${classId}) is null;`),
    "t",
  );
  assert.equal(
    json(actor(other, `select app.current_gym_class_bookings(null)`)).items[0]
      .status,
    "reserved",
  );
  const cancel = `select app.mutate_owned_gym_class(${gym},${newid()},jsonb_build_object('action','cancel-class','id',${classId},'revision',${revision}))`;
  query(actor(owner, cancel));
  query(actor(owner, cancel));
  assert.equal(
    json(actor(other, `select app.gym_class_booking_detail(${gym},${classId})`))
      .reservation.status,
    "gym-cancelled",
  );
  assert.equal(
    json(actor(other, `select app.current_gym_class_bookings(null)`)).items[0]
      .status,
    "gym-cancelled",
  );
  assert.equal(
    json(actor(owner, `select app.owned_gym_class_roster(${gym},${classId})`))
      .length,
    0,
  );
  console.log(
    "PASS populated gym class upgrade and rollback, capacity, last-seat race, actor privacy, exact retries, visibility, and cancellation",
  );
} finally {
  if (created)
    run(["exec", container, "dropdb", "-U", "supabase_admin", database]);
}
