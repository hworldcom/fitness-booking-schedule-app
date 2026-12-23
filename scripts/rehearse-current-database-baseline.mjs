import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  activeDirectory,
  archiveDirectory,
  baselineFile,
  baselineVersion,
  migrationDigest,
  planMigrationHistory,
  readArchivedMigrations,
  supabaseDirectory,
} from "./lib/migration-history.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = join(root, "node_modules/.bin/supabase");
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 1 && args[0] === "--generate"));
const generating = args.includes("--generate");
const { manifest, files } = readArchivedMigrations();
const workdir = mkdtempSync(join(tmpdir(), "mov481-baseline-"));
const suffix = randomBytes(5).toString("hex");
const project = `mov481-baseline-${suffix}`;
const container = `supabase_db_${project}`;
const candidate = `mov480_${suffix}`;
const reference = "mov481_reference";
const retained = "mov481_retained";
const port = 56422;
const seed = readFileSync(join(supabaseDirectory, "seed.sql"), "utf8");
const oldBaseline = readFileSync(join(archiveDirectory, files[0]), "utf8");
const options = { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 };

function command(file, argv, input, env = process.env) {
  return execFileSync(file, argv, {
    ...options,
    input,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 240_000,
  });
}

function supabase(argv, directory = workdir) {
  return command(cli, [...argv, "--workdir", directory]);
}

function docker(argv, input) {
  return command("docker", ["exec", "-i", container, ...argv], input);
}

function query(db, sql) {
  return docker(
    ["psql", "-XqAt", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1"],
    sql,
  ).trim();
}

function replay(db, sources) {
  const setup = `create schema supabase_migrations;
    create table supabase_migrations.schema_migrations
      (version text primary key, statements text[], name text);`;
  query(
    db,
    setup +
      sources
        .map(
          ([file, sql]) =>
            `\nbegin;\n${sql}\ninsert into supabase_migrations.schema_migrations(version, statements, name)
      values (${literal(file.slice(0, 14))}, array[${literal(sql)}], ${literal(file.slice(15, -4))});\ncommit;`,
        )
        .join("\n"),
  );
}

function isolatedConfig(name) {
  return `project_id = "${name}"
[api]
port = 56421
[db]
port = ${port}
shadow_port = 56420
major_version = 17
[db.seed]
enabled = false
`;
}

function apply(db, sources, name) {
  const directory = join(workdir, name);
  const supabase = join(directory, "supabase");
  const directoryMigrations = join(supabase, "migrations");
  mkdirSync(directoryMigrations, { recursive: true });
  writeFileSync(join(supabase, "config.toml"), isolatedConfig(project));
  for (const [file, sql] of sources)
    writeFileSync(join(directoryMigrations, file), sql);
  return command(cli, [
    "migration",
    "up",
    "--db-url",
    `postgresql://postgres:postgres@127.0.0.1:${port}/${db}`,
    "--workdir",
    directory,
  ]);
}

function dump(db, schemas) {
  return docker([
    "pg_dump",
    "-U",
    "supabase_admin",
    "-d",
    db,
    "--schema-only",
    ...schemas,
  ])
    .replace(/^\\(?:un)?restrict .*\n/gm, "")
    .replace(/^--\n-- PostgreSQL database dump complete\n--\s*$/m, "")
    .replace(/^-- Dumped (?:from|by).*\n/gm, "")
    .trim();
}

function blocks(sql) {
  return sql.split(/(?=^--\n-- Name: )/m).map((part) => part.trim());
}

const bootstrapControls = [
  "ai_audio_control",
  "ai_budget_control",
  "ai_budget_currency_control",
  "ai_speech_control",
];
const bucketNames = [
  "account-avatars",
  "coach-banners",
  "coach-gallery",
  "coach-portraits",
  "event-banners",
];
const settings = `select coalesce(jsonb_agg(jsonb_build_array(id,name,public,file_size_limit,allowed_mime_types)
 order by id),'[]')::text from storage.buckets`;
const literal = (value) => "'" + value.replaceAll("'", "''") + "'";
const externalSchemas = [
  "--exclude-schema=app",
  "--exclude-schema=supabase_migrations",
];
const projectObject =
  /^(?:CREATE POLICY (?:account_avatars_|coach_portraits_|coach_banners_|coach_gallery_|event_banners_)\w+ ON storage\.objects|CREATE TRIGGER (?:coach_gallery_object_lock|registration_staff_email|registration_verification_staff_email) )/m;

function nonemptyTables(db) {
  return JSON.parse(
    query(
      db,
      `select coalesce(jsonb_agg(tablename order by tablename),'[]')::text
    from pg_tables where schemaname='app' and
    (xpath('/table/row/present/text()', query_to_xml(
      format('select exists(select from app.%I) as present',tablename),false,false,'')))[1]::text = 'true';`,
    ),
  );
}

function controls(db) {
  return query(
    db,
    bootstrapControls
      .map(
        (table) =>
          `select '${table}', coalesce(jsonb_agg(to_jsonb(t)-'authority_id'), '[]') from app.${table} t;`,
      )
      .join("\n"),
  );
}

function generateBaseline(pristineExternal) {
  const buckets = JSON.parse(query(reference, settings));
  assert.deepEqual(
    buckets.map(([name]) => name),
    bucketNames,
  );
  assert.deepEqual(nonemptyTables(reference), bootstrapControls);
  for (const table of bootstrapControls) {
    assert.equal(
      query(reference, `select count(*) from app.${table} where singleton`),
      "1",
    );
    const identity = query(
      reference,
      `select to_jsonb(t)->>'authority_id' from app.${table} t`,
    );
    if (identity) assert.match(identity, /^[\da-f-]{36}$/);
  }
  assert.equal(
    query(
      reference,
      "select (select count(*) from auth.users) + (select count(*) from storage.objects)",
    ),
    "0",
  );

  const external = blocks(dump(reference, externalSchemas));
  assert.deepEqual(
    external.filter((part) => !projectObject.test(part)).sort(),
    blocks(pristineExternal).sort(),
    "Archived replay changed managed infrastructure beyond the identified application objects.",
  );
  const projectSql = external
    .filter((part) => projectObject.test(part))
    .join("\n\n");
  const roleFiles = files.filter((file) =>
    [
      "20261023000100",
      "20261025000100",
      "20261114000200",
      "20261128000200",
    ].includes(file.slice(0, 14)),
  );
  const roles = roleFiles
    .map((file) =>
      readFileSync(join(archiveDirectory, file), "utf8")
        .split("grant usage on schema app to ")[0]
        .trim(),
    )
    .join("\n\n");
  const baseRoles = oldBaseline
    .slice(
      oldBaseline.indexOf("do $$ begin"),
      oldBaseline.indexOf("--\n-- PostgreSQL database dump"),
    )
    .trim();
  const values = buckets
    .map(
      ([id, name, publicRead, maxSize, mimes]) =>
        `(${literal(id)}, ${literal(name)}, ${publicRead}, ${maxSize}, array[${mimes.map(literal).join(", ")}]::text[])`,
    )
    .join(",\n");
  return `-- MOV-481: fresh database baseline generated from the archived canonical chain.
-- Reproduce with scripts/rehearse-current-database-baseline.mjs.
-- Existing databases keep their archived migration lineage.
${baseRoles}

${roles}
grant app_notification_worker to postgres;

${dump(reference, ["--schema=app"])}

-- Managed Auth/Storage objects owned by the application migrations.
SET row_security = on;
${projectSql}

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values
${values};

-- Empty deployment control rows use server defaults, including fresh authority IDs.
${bootstrapControls.map((table) => `insert into app.${table}(singleton) values(true);`).join("\n")}
SET check_function_bodies = true;
`;
}

// Reparse CHECK expressions once on each side so equivalent Postgres
// parenthesization compares equally. Preserve the enforcement flags.
const normalizedChecks = `begin;
create temporary table baseline_checks (relation text, name text, definition text, flags boolean[]);
do $$ declare item record; target text; begin
  for item in select c.*, t.relname from pg_constraint c
    join pg_class t on t.oid=c.conrelid where c.connamespace='app'::regnamespace and c.contype='c'
  loop
    target := 'baseline_check_'||item.conrelid;
    execute format('create temporary table if not exists %I (like app.%I)',target,item.relname);
    execute format('alter table pg_temp.%I add constraint %I %s',target,item.conname,pg_get_constraintdef(item.oid));
    insert into baseline_checks select item.relname,item.conname,pg_get_constraintdef(oid),
      array[item.convalidated,item.connoinherit,item.condeferrable,item.condeferred]
    from pg_constraint where conrelid=to_regclass('pg_temp.'||target) and conname=item.conname;
  end loop;
end $$;
select jsonb_agg(to_jsonb(c) order by relation,name)::text from baseline_checks c;
rollback;`;

function compareSchema(left, right) {
  const objects = (db) =>
    blocks(
      dump(db, ["--exclude-schema=supabase_migrations"]).replace(
        /^\s*CONSTRAINT .+ CHECK .*\n/gm,
        "",
      ),
    ).sort();
  const expected = new Set(objects(left));
  const actual = new Set(objects(right));
  const header = (part) =>
    part.split("\n").find((line) => line.startsWith("-- Name:")) ??
    part.slice(0, 80);
  const missing = [...expected].filter((part) => !actual.has(part)).map(header);
  const changed = [...actual].filter((part) => !expected.has(part)).map(header);
  assert.deepEqual({ missing, changed }, { missing: [], changed: [] });
  assert(query(left, normalizedChecks).length > 2);
  assert.equal(query(left, normalizedChecks), query(right, normalizedChecks));
  return expected.size;
}

const ledger = (db) =>
  query(
    db,
    "select version from supabase_migrations.schema_migrations order by version",
  ).split("\n");
const fingerprints = `select jsonb_object_agg(name, fingerprint) from (
  select schemaname||'.'||tablename as name,
    (xpath('/table/row/digest/text()',query_to_xml(format(
      'select md5(coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text)::text,''[]'')) digest from %I.%I x',
      schemaname,tablename),false,false,'')))[1]::text as fingerprint
  from pg_tables where schemaname='app' or schemaname='auth'
    or (schemaname='storage' and tablename in ('buckets','objects'))) as fingerprints;`;
const testUrl = (db) =>
  `postgresql://postgres:postgres@127.0.0.1:${port}/${db}`;

function recordSummary(database, table) {
  return query(
    database,
    `select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]') from ${table} t;`,
  );
}

function rehearseForward(sources) {
  const forward = "20261223000400_mov481_rehearsal.sql";
  const paths = { archived: files, active: [baselineFile, forward] };
  const legacyVersions = files.map((name) => name.slice(0, 14));
  for (const versions of [
    legacyVersions.slice(0, 55),
    legacyVersions.slice(0, 99),
    legacyVersions,
  ]) {
    const plan = planMigrationHistory(paths, { versions, hasApp: true });
    assert.equal(plan.lineage, "retained");
    assert.deepEqual(plan.pending, [...files.slice(versions.length), forward]);
  }
  const gap = planMigrationHistory(paths, {
    versions: legacyVersions.filter((_, i) => i !== 75),
    hasApp: true,
  });
  assert(gap.hasGaps);
  assert.throws(
    () =>
      planMigrationHistory(paths, {
        versions: [...legacyVersions, baselineVersion],
        hasApp: true,
      }),
    /mixed/,
  );
  assert.throws(
    () =>
      planMigrationHistory(paths, {
        versions: ["20261012000100"],
        hasApp: true,
      }),
    /Unknown/,
  );
  assert.throws(
    () => planMigrationHistory(paths, { versions: [], hasApp: true }),
    /disagree/,
  );
  assert.throws(
    () =>
      planMigrationHistory(paths, {
        versions: ["20261012000100"],
        hasApp: false,
      }),
    /disagree/,
  );
  assert.throws(
    () =>
      planMigrationHistory(paths, {
        versions: [legacyVersions[0], forward.slice(0, 14)],
        hasApp: true,
      }),
    /before the archived/,
  );
  replay(retained, sources.slice(0, files.length - 3));
  query(retained, `begin;\n${seed}\ncommit;`);
  query(
    retained,
    `with person as (
    insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)
      values(gen_random_uuid(),'baseline-owner@fixture.test',now(),false,false)
      returning id
  ) select identity_profile_id from person, lateral app.enroll_application_identity(person.id,'Baseline Owner');
  insert into storage.objects(bucket_id,name) values('account-avatars','mov481-fixture.webp');`,
  );
  const preservedTables = [
    "auth.users",
    "storage.buckets",
    "storage.objects",
    "app.profiles",
    "app.coach_booking_requests",
    "app.coach_private_bookings",
  ];
  const prior = preservedTables.map((table) => recordSummary(retained, table));
  const legacy = planMigrationHistory(paths, {
    versions: ledger(retained),
    hasApp: true,
  });
  const fresh = planMigrationHistory(paths, {
    versions: ledger(candidate),
    hasApp: true,
  });
  assert.deepEqual(legacy.pending, [...files.slice(-3), forward]);
  assert.deepEqual(fresh.pending, [forward]);
  const archivedSources = new Map(sources);
  const getSources = (plan, sql) =>
    plan.files.map((file) => [
      file,
      file === forward ? sql : archivedSources.get(file),
    ]);
  const sql = "create table app.mov481_forward_proof (id integer primary key);";
  const before = query(candidate, fingerprints);
  const originalLedger = `select md5(jsonb_agg(to_jsonb(t) order by version)::text)
    from supabase_migrations.schema_migrations t where version <= '${legacyVersions.at(-4)}';`;
  const ledgerBefore = query(retained, originalLedger);
  assert.throws(
    () =>
      apply(
        candidate,
        getSources(fresh, sql + "\nselect 1/0;"),
        "failing-forward",
      ),
    (error) => {
      const output = String(error.stderr) + String(error.stdout);
      assert.match(
        output,
        /division by zero|22012/i,
        `Unexpected SQL failure (exit ${error.status}, signal ${error.signal}).`,
      );
      return true;
    },
  );
  assert.deepEqual(ledger(candidate), [baselineVersion]);
  assert.equal(
    query(candidate, "select to_regclass('app.mov481_forward_proof') is null"),
    "t",
  );
  assert.equal(query(candidate, fingerprints), before);
  for (const [db, plan, tag] of [
    [candidate, fresh, "fresh"],
    [retained, legacy, "retained"],
  ]) {
    apply(db, getSources(plan, sql), `${tag}-forward`);
    apply(db, getSources(plan, sql), `${tag}-forward-repeat`);
    assert.deepEqual(ledger(db), [
      ...(tag === "fresh" ? [baselineVersion] : legacyVersions),
      forward.slice(0, 14),
    ]);
    assert.equal(
      query(db, "select to_regclass('app.mov481_forward_proof') is not null"),
      "t",
    );
  }
  assert.deepEqual(
    preservedTables.map((table) => recordSummary(retained, table)),
    prior,
  );
  assert.equal(query(retained, originalLedger), ledgerBefore);
  compareSchema(candidate, retained);
}

try {
  const supabaseDir = join(workdir, "supabase");
  mkdirSync(supabaseDir);
  writeFileSync(join(supabaseDir, "config.toml"), isolatedConfig(project));
  console.log(
    `Starting owned Supabase database project ${project} on port ${port}.`,
  );
  supabase([
    "start",
    "--exclude",
    "gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor",
  ]);
  const infrastructure = dump("postgres", []);
  query(
    "postgres",
    "create extension if not exists pgcrypto with schema extensions; create extension if not exists btree_gist with schema extensions;",
  );
  const pristineWithExtensions = dump("postgres", externalSchemas);
  for (const db of [reference, candidate, retained]) {
    docker(["createdb", "-U", "supabase_admin", "-O", "postgres", db]);
    docker(
      [
        "psql",
        "-XqAt",
        "-U",
        "supabase_admin",
        "-d",
        db,
        "-v",
        "ON_ERROR_STOP=1",
      ],
      infrastructure,
    );
  }
  const archived = files.map((file) => [
    file,
    readFileSync(join(archiveDirectory, file), "utf8"),
  ]);
  replay(reference, archived);
  console.log(
    `Replayed ${files.length} archived migrations in the owned reference database.`,
  );
  const generated = generateBaseline(pristineWithExtensions);
  const artifact = join(activeDirectory, baselineFile);
  if (!generating) {
    assert.equal(
      migrationDigest(generated),
      manifest.baselineSha256,
      "Generated baseline is not reproducible.",
    );
    assert.equal(
      readFileSync(artifact, "utf8"),
      generated,
      "Checked-in baseline differs from generated SQL.",
    );
  }
  apply(candidate, [[baselineFile, generated]], "one-baseline");
  const count = compareSchema(reference, candidate);
  assert.equal(query(candidate, settings), query(reference, settings));
  assert.deepEqual(nonemptyTables(candidate), bootstrapControls);
  assert.equal(controls(candidate), controls(reference));
  const beforeRefusal = query(reference, fingerprints);
  assert.throws(
    () => query(reference, `begin;\n${generated}\ncommit;`),
    (error) =>
      String(error.stderr).includes("Baseline requires an empty app schema"),
  );
  assert.equal(query(reference, fingerprints), beforeRefusal);
  console.log(
    `Compared ${count} schema blocks including managed Auth/Storage objects and verified bootstrap, security and existing-schema refusal.`,
  );
  query(candidate, `begin;\n${seed}\ncommit;`);
  console.log(
    command(
      process.execPath,
      [
        "--import",
        "tsx",
        "--conditions=react-server",
        "--test",
        "tests/database/seed.test.ts",
        "tests/database/retired-training-storage.test.ts",
      ],
      undefined,
      { ...process.env, DATABASE_TEST_URL: testUrl(candidate) },
    ),
  );
  rehearseForward([...archived, [baselineFile, generated]]);
  if (generating) {
    writeFileSync(artifact, generated);
    writeFileSync(
      join(archiveDirectory, "manifest.json"),
      JSON.stringify(
        { ...manifest, baselineSha256: migrationDigest(generated) },
        null,
        2,
      ) + "\n",
    );
  }
  console.log(
    "The baseline, preserved ledger and future migration rollback/retry checks passed.",
  );
} catch (error) {
  if (error?.stderr)
    console.error(
      `Rehearsal subprocess failed (exit ${error.status}, signal ${error.signal}).\n${String(error.stderr).split("\n").slice(-35).join("\n")}`,
    );
  else
    console.error(
      error instanceof Error
        ? error.message
        : "Current baseline rehearsal failed.",
    );
  if (error?.stdout)
    console.error(String(error.stdout).split("\n").slice(-20).join("\n"));
  process.exitCode = 1;
} finally {
  try {
    supabase(["stop", "--no-backup"]);
  } catch (error) {
    console.error(
      `Could not stop owned Supabase project ${project}.`,
      error.stderr?.toString() ?? "",
    );
    process.exitCode = 1;
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
}
