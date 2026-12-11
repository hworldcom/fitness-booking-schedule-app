// MOV-354: clone schema only; retained data/authority are read-only and fingerprinted.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { verifiedDatabaseFingerprints } from "./lib/database-fingerprints.mjs";
import {
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
  assertLocalSupabaseConfiguration,
} from "./lib/local-supabase-project.mjs";

assert.equal(process.argv.length, 2, "No target overrides are accepted");
assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const tag = randomUUID().replaceAll("-", "").slice(0, 12),
  name = `mov354_${tag}_access`,
  login = `mov354_runtime_${tag}`,
  directory = `test-results/mov354/database/${tag}`;
mkdirSync(directory, { recursive: true, mode: 0o700 });
const owned = { container, databases: [], logins: [] };
const manifest = () =>
  writeFileSync(`${directory}/recovery.json`, JSON.stringify(owned, null, 2), {
    mode: 0o600,
  });
const docker = (args, input) =>
  execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...args],
    {
      input,
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
function query(database, statement) {
  assert.ok(
    database === "postgres" || owned.databases.includes(database),
    "Unowned target",
  );
  return docker(
    [
      "psql",
      "-X",
      "-qAt",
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
const hashes = `select jsonb_object_agg(name,hash) from (select schemaname||'.'||tablename name,(xpath('/table/row/hash/text()',query_to_xml(format('select md5(coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text)::text,''[]'')) hash from %I.%I x',schemaname,tablename),false,false,'')))[1]::text hash from pg_tables where schemaname='app' or(schemaname='auth' and tablename='users')or(schemaname='storage' and tablename in('buckets','objects'))) hashes;`;
const snapshot = () =>
  JSON.parse(
    verifiedDatabaseFingerprints(
      query("postgres", "set transaction read only;" + hashes),
    ),
  );
const roles = () =>
  query(
    "postgres",
    "set transaction read only; select md5(jsonb_agg(to_jsonb(r) order by oid)::text) from pg_authid r;",
  );
const authority = () =>
  query(
    "postgres",
    "set transaction read only; select md5(jsonb_agg(jsonb_build_object('name',p.oid::regprocedure::text,'owner',p.proowner,'acl',p.proacl,'config',p.proconfig,'security',p.prosecdef,'source',p.prosrc) order by p.oid)::text) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app';",
  );
const before = { data: snapshot(), roles: roles(), authority: authority() };
assert.equal(
  query(
    "postgres",
    `set transaction read only; select exists(select 1 from pg_database where datname='${name}') or exists(select 1 from pg_roles where rolname='${login}');`,
  ).trim(),
  "f",
);
manifest();
try {
  const schema = docker([
    "pg_dump",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
    "--schema-only",
  ]);
  owned.databases.push(name);
  manifest();
  docker(["createdb", "-U", "supabase_admin", "-O", "postgres", name]);
  query(name, schema);
  const password = randomUUID();
  owned.logins.push(login);
  manifest();
  query(
    name,
    `create role "${login}" login password '${password}' nosuperuser nocreatedb nocreaterole nobypassrls inherit in role app_runtime;`,
  );
  const output = execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--conditions=react-server",
      "--test",
      "--test-concurrency=1",
      "tests/database/assistant-speech-access.test.ts",
    ],
    {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      env: {
        ...process.env,
        DATABASE_TEST_URL: `postgresql://postgres:postgres@127.0.0.1:55322/${name}`,
        SPEECH_ACCESS_TEST_URL: `postgresql://${login}:${password}@127.0.0.1:55322/${name}`,
      },
    },
  );
  writeFileSync(`${directory}/contracts.log`, output, { mode: 0o600 });
  assert.doesNotMatch(output, /# SKIP|ℹ skipped [1-9]/);
  console.log(output);
} catch (error) {
  writeFileSync(
    `${directory}/failure.log`,
    `${error.stdout ?? ""}\n${error.stderr ?? ""}`,
    { mode: 0o600 },
  );
  throw new Error(`SQL rehearsal failed; inspect ${directory}/failure.log`);
} finally {
  for (const database of [...owned.databases].reverse()) {
    assert.equal(database, name);
    docker([
      "dropdb",
      "--if-exists",
      "--force",
      "-U",
      "supabase_admin",
      database,
    ]);
    owned.databases.splice(owned.databases.indexOf(database), 1);
    manifest();
  }
  for (const role of [...owned.logins].reverse()) {
    assert.equal(role, login);
    query("postgres", `drop role if exists "${role}";`);
    owned.logins.splice(owned.logins.indexOf(role), 1);
    manifest();
  }
  assert.deepEqual(snapshot(), before.data, "Retained rows changed");
  assert.equal(roles(), before.roles, "Retained roles changed");
  assert.equal(
    authority(),
    before.authority,
    "Retained function authority changed",
  );
  writeFileSync(
    `${directory}/preservation.json`,
    JSON.stringify({
      dataUnchanged: true,
      rolesUnchanged: true,
      functionsUnchanged: true,
      cleaned: true,
    }),
    { mode: 0o600 },
  );
  console.log(
    "PASS exact scratch cleanup; retained app/Auth-user/Storage rows, roles and function authority unchanged",
  );
}
