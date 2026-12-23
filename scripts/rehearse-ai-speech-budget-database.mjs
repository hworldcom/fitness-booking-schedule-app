// MOV-347: retained infrastructure is read-only; only exact recorded scratch targets are mutated.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { verifiedDatabaseFingerprints } from "./lib/database-fingerprints.mjs";
import {
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
  assertLocalSupabaseConfiguration,
} from "./lib/local-supabase-project.mjs";

assert.equal(
  process.argv.length,
  2,
  "This rehearsal accepts no target overrides",
);
assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const tag = randomUUID().replaceAll("-", "").slice(0, 12);
const directory = `test-results/ai-speech-budget-database/${tag}`;
mkdirSync(directory, { recursive: true, mode: 0o700 });
const created = [],
  logins = [],
  auxiliaryRoles = [];
const manifest = () =>
  writeFileSync(
    directory + "/recovery.json",
    JSON.stringify(
      {
        container,
        databases: created,
        logins,
        auxiliaryRoles,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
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
function query(name, sql) {
  assert.ok(
    name === "postgres" || created.includes(name),
    "Unowned SQL target",
  );
  return docker(
    [
      "psql",
      "-X",
      "-qAt",
      "-U",
      "supabase_admin",
      "-d",
      name,
      "-v",
      "ON_ERROR_STOP=1",
      "--single-transaction",
    ],
    sql,
  );
}
const hashes = `select jsonb_object_agg(name,hash) from (select schemaname||'.'||tablename name,(xpath('/table/row/hash/text()',query_to_xml(format('select md5(coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text)::text,''[]'')) hash from %I.%I x',schemaname,tablename),false,false,'')))[1]::text hash from pg_tables where schemaname='app' or(schemaname='auth' and tablename='users')or(schemaname='storage' and tablename in('buckets','objects'))) hashes;`;
const snapshot = (name) =>
  JSON.parse(
    verifiedDatabaseFingerprints(
      query(name, "set transaction read only;" + hashes),
    ),
  );
const attrs = `select jsonb_agg(jsonb_build_object('name',p.oid::regprocedure::text,'owner',p.proowner,'acl',p.proacl,'config',p.proconfig,'security',p.prosecdef,'volatility',p.provolatile,'sourceHash',md5(p.prosrc)) order by p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app';`;
const rolesQuery =
  "select md5(jsonb_agg(to_jsonb(r) order by oid)::text) from pg_authid r;";
const retained = snapshot("postgres"),
  roles = query("postgres", rolesQuery);
const target = "20261206000100_ai_speech_budget.sql";
const files = readdirSync("supabase/migration-history/20261223000200")
  .filter((f) => f.endsWith(".sql") && f < target)
  .sort();
const migration = readFileSync("supabase/migration-history/20261223000200/" + target, "utf8");
function lintSchema(name, phase) {
  assert.ok(created.includes(name));
  const lintUrl = new URL(
    `postgresql://postgres:postgres@127.0.0.1:55322/${name}`,
  );
  lintUrl.searchParams.set(
    "options",
    "-c app.current_run_id=00000000-0000-0000-0000-000000000000 -c app.current_profile_id=00000000-0000-0000-0000-000000000000 -c app.current_auth_user_id=00000000-0000-0000-0000-000000000000 -c app.current_run_role=member",
  );
  const output = execFileSync(
    "node_modules/.bin/supabase",
    [
      "db",
      "lint",
      "--db-url",
      lintUrl.href,
      "--schema",
      "app",
      "--output",
      "json",
      "--fail-on",
      "none",
    ],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  writeFileSync(`${directory}/${name}-${phase}-lint.json`, output, {
    mode: 0o600,
  });
  const parsed = JSON.parse(output);
  const results = Array.isArray(parsed) ? parsed : parsed.results;
  assert.ok(Array.isArray(results), "Unexpected schema lint output");
  assert.ok(
    results.every((r) => r.issues.every((issue) => issue.level !== "error")),
    "Schema lint errors; inspect owned evidence",
  );
  return results.sort((a, b) => a.function.localeCompare(b.function));
}
function createLogins(name) {
  const urls = {};
  for (const role of [
    "app_runtime",
    "anon",
    "authenticated",
    "service_role",
    "app_notification_worker",
    "app_media_worker",
    "app_calendar_worker",
    "app_ai_budget_worker",
  ]) {
    const login = `mov347_${role.replace("app_", "")}_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
      password = randomUUID();
    assert.equal(
      query(
        name,
        `select exists(select 1 from pg_roles where rolname='${login}');`,
      ).trim(),
      "f",
      "Fixture login already exists; refusing ownership",
    );
    logins.push(login);
    manifest();
    query(
      name,
      `create role "${login}" login password '${password}' nosuperuser nocreatedb nocreaterole nobypassrls inherit in role ${role};`,
    );
    urls[role] = `postgresql://${login}:${password}@127.0.0.1:55322/${name}`;
  }
  return urls;
}
if (
  query(
    "postgres",
    "set transaction read only; select exists(select 1 from pg_roles where rolname='app_ai_budget_worker');",
  ).trim() === "f"
)
  auxiliaryRoles.push("app_ai_budget_worker");
manifest();

const legacyFile = directory + "/legacy-text-budget.test.ts";
writeFileSync(
  legacyFile,
  readFileSync("tests/database/ai-budget.test.ts", "utf8").replaceAll(
    "mov316",
    "mov347",
  ),
  { mode: 0o600 },
);
writeFileSync(
  directory + "/legacy-audio-budget.test.ts",
  readFileSync("tests/database/ai-audio-budget.test.ts", "utf8").replaceAll(
    "mov340",
    "mov347",
  ),
  { mode: 0o600 },
);
try {
  const infrastructure = docker([
    "pg_dump",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
    "--schema-only",
  ]);
  for (const mode of [
    "fresh",
    "upgrade",
    "text-regression",
    "audio-regression",
  ]) {
    const name = `mov347_${mode.endsWith("regression") ? randomUUID().replaceAll("-", "").slice(0, 12) : tag}_${mode.endsWith("regression") ? "fresh" : mode}`;
    assert.equal(
      query(
        "postgres",
        `set transaction read only; select exists(select 1 from pg_database where datname='${name}');`,
      ).trim(),
      "f",
    );
    created.push(name);
    manifest();
    docker(["createdb", "-U", "supabase_admin", "-O", "postgres", name]);
    query(name, infrastructure + "\nDROP SCHEMA app CASCADE;");
    for (const file of files)
      query(name, readFileSync("supabase/migration-history/20261223000200/" + file, "utf8"));
    if (mode === "upgrade")
      query(name, readFileSync("supabase/seed.sql", "utf8"));
    const urls = createLogins(name);
    const runContracts = (file, phase) => {
      const output = execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--conditions=react-server",
          "--test",
          "--test-concurrency=1",
          file,
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            DATABASE_TEST_URL: `postgresql://postgres:postgres@127.0.0.1:55322/${name}`,
            AI_BUDGET_TEST_URLS: JSON.stringify(urls),
            AI_BUDGET_TEST_VALIDITY_DAYS: "30",
            AI_SPEECH_TEST_PHASE:
              phase === "prior-populated-history" ? "prior" : "after",
          },
          maxBuffer: 16 * 1024 * 1024,
        },
      );
      writeFileSync(`${directory}/${mode}-${phase}.log`, output, {
        mode: 0o600,
      });
      assert.doesNotMatch(
        output,
        /# SKIP|ℹ skipped [1-9]/,
        "Required SQL contracts were skipped",
      );
      console.log(output);
    };
    if (mode === "upgrade")
      runContracts(
        "tests/database/ai-speech-budget.test.ts",
        "prior-populated-history",
      );
    const before = snapshot(name),
      prior = query(name, attrs),
      priorLint = lintSchema(name, "before"),
      priorRoles = query("postgres", rolesQuery);
    docker(
      [
        "psql",
        "-X",
        "-qAt",
        "-U",
        "supabase_admin",
        "-d",
        name,
        "-v",
        "ON_ERROR_STOP=1",
      ],
      "begin;" + migration + "rollback;",
    );
    assert.deepEqual(snapshot(name), before, "Rollback changed existing data");
    assert.equal(
      query(name, attrs),
      prior,
      "Rollback changed function authority",
    );
    assert.equal(query("postgres", rolesQuery), priorRoles);
    assert.equal(
      query(
        name,
        "select to_regclass('app.ai_speech_control') is null;",
      ).trim(),
      "t",
    );
    query(name, migration);
    const after = snapshot(name);
    for (const [table, hash] of Object.entries(before))
      assert.equal(after[table], hash, "Migration changed " + table);
    assert.equal(
      query(
        name,
        "select (select count(*) from app.ai_speech_policies)+(select count(*) from app.ai_speech_reservations)+(select count(*) from app.ai_speech_settlements);",
      ).trim(),
      "0",
    );
    const current = JSON.parse(query(name, attrs));
    for (const item of JSON.parse(prior)) {
      const next = current.find((x) => x.name === item.name);
      assert.deepEqual(
        [
          "app.reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint)",
          "app.settle_ai_budget(uuid,uuid,jsonb)",
          "app.reserve_ai_audio_budget(uuid,uuid,uuid,text,text,integer)",
          "app.settle_ai_audio_budget(uuid,uuid,jsonb)",
        ].includes(item.name)
          ? { ...next, sourceHash: item.sourceHash }
          : next,
        item,
        "Changed preexisting function authority: " + item.name,
      );
    }
    if (mode === "text-regression")
      runContracts(legacyFile, "full-text-regression");
    else if (mode === "audio-regression")
      runContracts(
        directory + "/legacy-audio-budget.test.ts",
        "full-audio-regression",
      );
    else
      runContracts(
        "tests/database/ai-speech-budget.test.ts",
        "speech-contracts",
      );
    assert.deepEqual(
      lintSchema(name, "after"),
      priorLint,
      "Migration introduced schema lint findings",
    );
    console.log(
      `PASS MOV-347 ${mode}: shared cap, isolated SQL, preservation/rollback/reapply, exact authority and no schema lint regression`,
    );
  }
} catch (error) {
  if (error.stdout) console.error(String(error.stdout));
  if (error.stderr) console.error(String(error.stderr));
  throw error;
} finally {
  // Never use prefix cleanup. An interrupted run uses only this recovery manifest.
  for (const name of [...created].reverse()) {
    docker(["dropdb", "--if-exists", "--force", "-U", "supabase_admin", name]);
    created.splice(created.indexOf(name), 1);
    manifest();
  }
  for (const login of [...logins].reverse()) {
    query("postgres", `drop role if exists "${login}";`);
    logins.splice(logins.indexOf(login), 1);
    manifest();
  }
  for (const role of [...auxiliaryRoles]) {
    assert.equal(role, "app_ai_budget_worker");
    query("postgres", `drop role if exists "${role}";`);
    auxiliaryRoles.splice(auxiliaryRoles.indexOf(role), 1);
    manifest();
  }
  assert.deepEqual(
    snapshot("postgres"),
    retained,
    "Retained application/Auth/Storage rows changed",
  );
  assert.equal(
    query("postgres", rolesQuery),
    roles,
    "Retained roles/credentials changed",
  );
  console.log(
    "PASS exact scratch cleanup; retained application/Auth/Storage and roles unchanged",
  );
}
