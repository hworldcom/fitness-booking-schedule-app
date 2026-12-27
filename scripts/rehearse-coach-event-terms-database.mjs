import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { verifiedDatabaseFingerprints } from "./lib/database-fingerprints.mjs";
import {
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
  assertLocalSupabaseConfiguration,
} from "./lib/local-supabase-project.mjs";

const flags = process.argv.slice(2);
const privateDuration = flags.includes("--private-duration");
const studioCalendar = flags.includes("--studio-calendar");
const scheduledOnly = flags.includes("--scheduled-only");
const sharedAvailability = flags.includes("--shared-availability");
const eventPhotos = flags.includes("--event-photos");
const activityPhotos = flags.includes("--activity-photos");
const appointmentPhotos = flags.includes("--appointment-photos");
const calendarCheck = studioCalendar || scheduledOnly;
const testPrivate = privateDuration || calendarCheck;
assert.ok(
  Number(privateDuration) + Number(studioCalendar) + Number(scheduledOnly) +
    Number(sharedAvailability) + Number(eventPhotos) + Number(activityPhotos) + Number(appointmentPhotos) <= 1,
);
const [version, name, recoveryDirectory] = appointmentPhotos
  ? ["20261226000610", "appointment_photos", "appointment-photos"]
  : activityPhotos
  ? ["20261226000470", "class_activity_photos", "activity-photos"]
  : eventPhotos
  ? ["20261226000460", "event_photos", "event-photos"]
  : sharedAvailability
  ? ["20261226000450", "shared_availability_save", "shared-availability"]
  : scheduledOnly
  ? [
      "20261226000400",
      "studio_calendar_scheduled_activities",
      "scheduled-only-calendar",
    ]
  : studioCalendar
    ? [
        "20261226000300",
        "studio_calendar_dated_private_offerings",
        "studio-calendar",
      ]
    : privateDuration
      ? ["20261226000200", "dated_private_session_duration", "private-duration"]
      : ["20261226000100", "coach_event_terms", "coach-event-terms"];
const file = `${version}_${name}.sql`;
const migrationDir = "supabase/migrations";
const source = readFileSync(`${migrationDir}/${file}`, "utf8");
const appointmentPredecessors = appointmentPhotos ? [
  "20261226000500_gym_managed_appointment_catalog.sql",
  "20261226000600_gym_managed_appointment_slots.sql",
] : [];
let pendingPredecessors = [];
let newManagedCatalog = false;
const install = flags.includes("--install-local");
const upgradeOnly = flags.includes("--upgrade-only");
assert.equal(
  flags.length,
  Number(install) + Number(testPrivate) + Number(upgradeOnly) +
    Number(sharedAvailability) + Number(eventPhotos) + Number(activityPhotos) + Number(appointmentPhotos),
);
assert.ok(
  flags.every((flag) =>
    [
      "--install-local",
      "--private-duration",
      "--studio-calendar",
      "--scheduled-only",
      "--shared-availability",
      "--event-photos",
      "--activity-photos",
      "--appointment-photos",
      "--upgrade-only",
    ].includes(flag),
  ),
);
assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));

const tag = randomUUID().replaceAll("-", "").slice(0, 12);
const created = [];
const localUrl = "postgresql://postgres:postgres@127.0.0.1:55322/";
const db = postgres(localUrl + "postgres", {
  max: 1,
  prepare: false,
  connect_timeout: 5,
  onnotice() {},
});

function docker(args, input) {
  return execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...args],
    {
      input,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
}

function query(database, statement) {
  assert.ok(created.includes(database));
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
      "--single-transaction",
    ],
    statement,
  );
}

function storageHashes() {
  return execFileSync(
    "docker",
    [
      "exec",
      "--workdir",
      "/mnt",
      "supabase_storage_movx-club-local",
      "find",
      ".",
      "-type",
      "f",
      "-exec",
      "sha256sum",
      "{}",
      "+",
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter(Boolean)
    .sort();
}

async function snapshot(sql) {
  const [tables] = await sql.unsafe(`
    select jsonb_object_agg(schemaname||'.'||tablename, hash) as hashes
    from (
      select schemaname,tablename,
        (xpath('/table/row/hash/text()',query_to_xml(format(
          'select md5(coalesce(jsonb_agg(row_data order by row_data::text)::text, ''[]'')) hash
           from (select to_jsonb(x) %s as row_data from %I.%I x %s) rows',
          case when ${appointmentPhotos} and schemaname='app' and tablename='event_photos'
            then '- array[''coach_appointment_id'',''gym_appointment_id'',''managed_appointment_id'']'
            when not ${testPrivate || sharedAvailability || eventPhotos || activityPhotos || appointmentPhotos} and schemaname='app' and tablename='coach_group_sessions' then '- ''is_donation''' else '' end,
          schemaname,tablename,
          case when ${eventPhotos} and schemaname='storage' and tablename='buckets' then 'where x.id <> ''event-photos''' else '' end
        ),false,false,'')))[1]::text as hash
      from pg_tables
      where (schemaname in ('app','auth')
         or (schemaname='storage' and tablename in ('buckets','objects')))
        and not (${eventPhotos} and schemaname='app' and tablename='event_photos')
        and not (${newManagedCatalog} and schemaname='app' and tablename='gym_managed_appointments')
    ) t`);
  verifiedDatabaseFingerprints(JSON.stringify(tables.hashes));
  const [access] = await sql`select
    (select md5(jsonb_agg(to_jsonb(r) order by r.rolname)::text) from pg_authid r) as roles,
    (select md5(jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,p.proacl,p.proowner,p.prosecdef)
      order by p.oid::regprocedure::text)::text) from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='app'
      and not (${privateDuration} and p.proname in (
        'dated_private_session_range', 'private_booking_slot_in_horizon', 'private_booking_slot_request_eligibility'
      )) and not (${eventPhotos} and p.proname in (
        'coach_event_accepts_photos', 'gym_event_photos_are_public', 'owned_event_photos_access',
        'event_photo_snapshot', 'set_owned_event_photo', 'current_event_photo_storage_owner',
        'can_remove_unattached_event_photo', 'can_read_public_event_photo',
        'community_event_media_is_visible', 'can_read_community_event_media'
      )) and not (${appointmentPhotos} and p.proname in (
        'appointment_photo_matches', 'appointment_photos_are_public', 'owned_appointment_photos_access',
        'appointment_photo_snapshot', 'set_owned_appointment_photo'
      )) and not (${newManagedCatalog} and p.proname in (
        'valid_gym_appointment_windows', 'valid_gym_appointment_overrides', 'gym_appointment_coach',
        'current_owned_gym_managed_appointments', 'save_owned_gym_managed_appointment'
      )) and not (${pendingPredecessors.some((item) => item.version === "20261226000600")}
         and p.proname = 'gym_managed_appointment_candidate_times')) as routines`;
  assert.ok(access.roles && access.routines);
  const versions =
    await sql`select version,name,statements from supabase_migrations.schema_migrations order by version`;
  return { tables: tables.hashes, access, versions: Array.from(versions) };
}

async function identity(sql) {
  return (
    await sql`select current_database() as database,
    (select system_identifier::text from pg_control_system()) as cluster,
    (select oid::text from pg_database where datname=current_database()) as oid`
  )[0];
}

async function applyWithLedger(tx) {
  await tx.unsafe("set local lock_timeout='5s'");
  for (const migration of pendingPredecessors) {
    await tx.unsafe(migration.statements[0]);
    await tx`insert into supabase_migrations.schema_migrations(version,name,statements)
       values(${migration.version},${migration.name},${migration.statements}::text[])`;
  }
  await tx.unsafe(source);
  if (newManagedCatalog) {
    const [catalog] = await tx`select count(*)::int as drafts from app.gym_managed_appointments`;
    assert.equal(catalog.drafts, 0, "New gym catalog must start empty");
  }
  if (privateDuration) {
    const routines =
      await tx`select p.proname, pg_get_userbyid(p.proowner) owner,
      has_function_privilege('app_runtime',p.oid,'execute') runtime_access,
      exists (select 1 from aclexplode(p.proacl) acl where acl.grantee=0) public_access
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='app' and p.proname in (
        'dated_private_session_range', 'private_booking_slot_in_horizon', 'private_booking_slot_request_eligibility'
      )`;
    assert.equal(routines.length, 3);
    assert.ok(
      routines.every(
        ({ owner, runtime_access, public_access }) =>
          owner === "app_owner" && !runtime_access && !public_access,
      ),
    );
  }
  await tx`insert into supabase_migrations.schema_migrations(version,name,statements)
    values(${version},${name},${[source]}::text[])`;
}

function allocate(mode) {
  const database = testPrivate
    ? `mov439_private_${mode === "upgrade" ? tag : randomUUID().replaceAll("-", "").slice(0, 12)}`
    : `${eventPhotos || activityPhotos || appointmentPhotos ? "mov488" : sharedAvailability ? "mov501" : "mov493"}_${tag}_${mode}`;
  docker(["createdb", "-U", "supabase_admin", "-O", "postgres", database]);
  created.push(database);
  console.log(`Created owned scratch database ${database}.`);
  return database;
}

function checkTerms(database) {
  execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--conditions=react-server",
      "--test",
      ...(eventPhotos || activityPhotos || appointmentPhotos
        ? ["tests/database/event-photos.test.ts"]
        : sharedAvailability
        ? ["tests/database/effective-availability.test.ts"]
        : [
            testPrivate
              ? "tests/database/private-session-settings.test.ts"
              : "tests/database/coach-event-terms.test.ts",
          ]),
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        DATABASE_TEST_URL: localUrl + database,
        MOVX_VERIFY_ACTIVITY_PHOTOS: activityPhotos || appointmentPhotos ? "1" : "0",
        MOVX_VERIFY_APPOINTMENT_PHOTOS: appointmentPhotos ? "1" : "0",
        MOVX_VERIFY_STUDIO_CALENDAR: calendarCheck ? "1" : "0",
        MOVX_VERIFY_SCHEDULED_ONLY: scheduledOnly ? "1" : "0",
      },
    },
  );
}

function checkApplied(before, after) {
  assert.deepEqual(after.tables, before.tables, "Original data changed");
  assert.deepEqual(after.access, before.access, "Runtime authority changed");
  const applied = [...pendingPredecessors, { version, name, statements: [source] }];
  const appliedVersions = new Set(applied.map((entry) => entry.version));
  assert.deepEqual(after.versions.filter((entry) => !appliedVersions.has(entry.version)), before.versions);
  assert.deepEqual(after.versions.filter((entry) => appliedVersions.has(entry.version)), applied);
}

try {
  const identityBefore = await identity(db);
  assert.equal(identityBefore.database, "postgres");
  if (appointmentPhotos) {
    const installed = await db`select version from supabase_migrations.schema_migrations`;
    pendingPredecessors = appointmentPredecessors.flatMap((filename) => {
      const match = /^(\d+)_(.+)\.sql$/.exec(filename);
      if (installed.some((entry) => entry.version === match[1])) return [];
      return [{ version: match[1], name: match[2], statements: [readFileSync(`${migrationDir}/${filename}`, "utf8")] }];
    });
    newManagedCatalog = pendingPredecessors.some((item) => item.version === "20261226000500");
  }
  const before = await db.begin("read only", snapshot);
  const installedPhotoMigration = appointmentPhotos && before.versions.find((entry) => entry.version === version);
  if (installedPhotoMigration) {
    assert.deepEqual(installedPhotoMigration, { version, name, statements: [source] });
    assert.ok(!install, "The appointment photo migration is already installed.");
  }
  const beforeStorage = storageHashes();
  const backup = docker([
    "pg_dump",
    "-Fc",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
  ]);
  assert.deepEqual(await db.begin("read only", snapshot), before);
  assert.deepEqual(storageHashes(), beforeStorage);

  if (install) {
    const plan = execFileSync(
      "npm",
      ["run", "--silent", "db:migrate", "--", "--check"],
      { encoding: "utf8" },
    );
    if (appointmentPhotos) {
      assert.deepEqual(plan.trim().split("\n").slice(1), [
        ...pendingPredecessors.map((entry) => `${entry.version}_${entry.name}.sql`),
        file,
      ], "The pending plan must contain exactly the reviewed appointment migrations.");
    } else if (sharedAvailability || eventPhotos || activityPhotos) {
      assert.equal(plan.trim().split("\n")[1], file, "The selected migration must be first pending.");
    } else {
      assert.ok(plan.includes("Pending: 1.") && plan.trim().endsWith(file));
    }
    const directory = `test-results/${recoveryDirectory}-local/${tag}`;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(`${directory}/database.dump`, backup, {
      mode: 0o600,
      flag: "wx",
    });
    writeFileSync(
      `${directory}/roles.sql`,
      docker(["pg_dumpall", "-U", "supabase_admin", "--roles-only"]),
      { mode: 0o600, flag: "wx" },
    );
    const archive = execFileSync(
      "docker",
      [
        "exec",
        "supabase_storage_movx-club-local",
        "tar",
        "-C",
        "/mnt",
        "-cf",
        "-",
        ".",
      ],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    writeFileSync(`${directory}/storage.tar`, archive, {
      mode: 0o600,
      flag: "wx",
    });
    assert.deepEqual(storageHashes(), beforeStorage);
    console.log(`Private recovery copies saved under ${directory}.`);
  }

  const upgrade = allocate("upgrade");
  docker(
    [
      "pg_restore",
      "-U",
      "supabase_admin",
      "-d",
      upgrade,
      "--exit-on-error",
      "--single-transaction",
    ],
    backup,
  );
  const upgraded = postgres(localUrl + upgrade, {
    max: 1,
    prepare: false,
    onnotice() {},
  });
  try {
    assert.deepEqual(await upgraded.begin("read only", snapshot), before);
    if (!installedPhotoMigration) {
      const rollback = new Error("Intentional fixture rollback");
      await assert.rejects(
        upgraded.begin(async (tx) => {
          await applyWithLedger(tx);
          checkApplied(before, await snapshot(tx));
          throw rollback;
        }),
        (error) => error === rollback,
      );
      assert.deepEqual(await upgraded.begin("read only", snapshot), before);
      await upgraded.begin(applyWithLedger);
      checkApplied(before, await upgraded.begin("read only", snapshot));
    }
  } finally {
    await upgraded.end();
  }
  checkTerms(upgrade);
  console.log(installedPhotoMigration
    ? "PASS populated restore with the installed appointment photo migration and identical data and authority"
    : "PASS populated restore, SQL and ledger rollback, and preserved original rows and authority");


  if (!upgradeOnly) {
    const fresh = allocate("fresh");
    const infrastructure = docker([
      "pg_dump",
      "--schema-only",
      "-U",
      "supabase_admin",
      "-d",
      "postgres",
    ]).toString("utf8");
    query(fresh, infrastructure + "\nDROP SCHEMA app CASCADE;\n");
    for (const migration of readdirSync(migrationDir)
      .filter((value) => value.endsWith(".sql"))
      .sort())
      query(fresh, readFileSync(`${migrationDir}/${migration}`, "utf8"));
    query(fresh, readFileSync("supabase/seed.sql", "utf8"));
    checkTerms(fresh);
    console.log(`PASS fresh migration chain and restricted ${name} checks`);
  }

  assert.deepEqual(await db.begin("read only", snapshot), before);
  assert.deepEqual(storageHashes(), beforeStorage);
  if (install) {
    await db.begin(async (tx) => {
      assert.deepEqual(await identity(tx), identityBefore);
      assert.deepEqual(await snapshot(tx), before);
      await applyWithLedger(tx);
      checkApplied(before, await snapshot(tx));
    });
    checkApplied(before, await db.begin("read only", snapshot));
    assert.deepEqual(storageHashes(), beforeStorage);
    console.log(
      `PASS installed the reviewed migrations through ${file} on localhost and preserved existing data`,
    );
  } else {
    console.log("Retained database was read only.");
  }
} finally {
  for (const database of created)
    docker(["dropdb", "-U", "supabase_admin", "--force", database]);
  await db.end();
}
