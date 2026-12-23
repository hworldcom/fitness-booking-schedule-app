// MOV-320: one unchanged migration, exact retained local target, no account grant.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";
import {
  assertLocalSupabaseConfiguration,
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
} from "./lib/local-supabase-project.mjs";
import { verifiedDatabaseFingerprints } from "./lib/database-fingerprints.mjs";

const args = process.argv.slice(2),
  apply = args[0] === "--apply";
assert.ok(
  args.length === 0 ||
    (args.length === 1 && args[0] === "--check") ||
    (args.length === 3 && apply && args[1] === "--confirm"),
  "Use --check or --apply --confirm <check token>.",
);
assertLocalSupabaseConfiguration(
  await readFile("supabase/config.toml", "utf8"),
);
const target = "127.0.0.1:55322/postgres",
  file = "20261128000100_premium_ai_access.sql",
  version = file.slice(0, 14),
  source = await readFile("supabase/migration-history/20261223000200/" + file, "utf8");
const sha = (value) => createHash("sha256").update(value).digest("hex");
assert.equal(
  sha(source),
  sha(execFileSync("git", ["show", "HEAD:supabase/migration-history/20261223000200/" + file])),
  "Migration must match the reviewed committed source.",
);
const db = postgres(
  "postgresql://supabase_admin:postgres@127.0.0.1:55322/postgres",
  {
    max: 1,
    prepare: false,
    ssl: false,
    onnotice() {},
    connect_timeout: 5,
    connection: { statement_timeout: 90000 },
  },
);
const output = path.resolve("test-results/local-premium-install", randomUUID());
let phase = "read-only preflight",
  restoreName,
  owned = false;
const docker = (parameters, input) =>
  execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...parameters],
    { input, maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] },
  );
const privateFile = (name, value) =>
  writeFile(path.join(output, name), value, { mode: 0o600 });
const quoted = (name) => '"' + name.replaceAll('"', '""') + '"';
const fingerprintQuery = `select jsonb_object_agg(name,hash) value from (select schemaname||'.'||tablename name,(xpath('/table/row/hash/text()',query_to_xml(format('select md5(coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text)::text,''[]'')) hash from %I.%I x',schemaname,tablename),false,false,'')))[1]::text hash from pg_tables where schemaname='app' or schemaname='auth' or(schemaname='storage' and tablename in('buckets','objects'))) hashes;`;
const fingerprints = async (sql) => {
  const [row] = await sql.unsafe(fingerprintQuery);
  return JSON.parse(verifiedDatabaseFingerprints(JSON.stringify(row.value)));
};
const routines = async (sql) =>
  (
    await sql`select jsonb_agg(jsonb_build_object('name',p.oid::regprocedure::text,'owner',p.proowner,'acl',p.proacl,'config',p.proconfig,'security',p.prosecdef,'volatility',p.provolatile,'sourceHash',md5(p.prosrc)) order by p.oid::regprocedure::text) value from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app'`
  )[0].value;
const roles = async (sql) =>
  (
    await sql`select md5(jsonb_agg(to_jsonb(r) order by oid)::text) value from pg_authid r`
  )[0].value;
const ledger = async (sql) =>
  (
    await sql`select version,name,statements from supabase_migrations.schema_migrations order by version`
  ).map((row) => ({ ...row }));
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
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  )
    .trim()
    .split("\n")
    .filter(Boolean)
    .sort();
}
async function environment() {
  let bytes = null;
  try {
    bytes = await readFile(".env.local");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return bytes;
}
async function identity(sql) {
  const [r] =
    await sql`select (select system_identifier::text from pg_control_system()) cluster,(select oid::text from pg_database where datname=current_database()) database_id,current_database() database_name,inet_server_port() port`;
  return r;
}
async function state(sql) {
  return {
    rows: await fingerprints(sql),
    routines: await routines(sql),
    roles: await roles(sql),
    ledger: await ledger(sql),
  };
}
async function preserve(sql, before) {
  const after = await fingerprints(sql);
  for (const [table, hash] of Object.entries(before.rows))
    assert.equal(after[table], hash, "Original table changed: " + table);
  const current = await routines(sql);
  for (const item of before.routines)
    assert.deepEqual(
      current.find((r) => r.name === item.name),
      item,
      "Original routine changed: " + item.name,
    );
  assert.equal(await roles(sql), before.roles, "Role credentials changed");
}
async function install(sql, before) {
  await sql.unsafe(
    "set local lock_timeout='5s';set local statement_timeout='90s';lock table supabase_migrations.schema_migrations in access exclusive mode",
  );
  for (const table of Object.keys(before.rows).sort())
    await sql.unsafe(
      `lock table ${table.split(".").map(quoted).join(".")} in share mode`,
    );
  assert.deepEqual(
    await ledger(sql),
    before.ledger,
    "Ledger changed since backup",
  );
  assert.deepEqual(
    await fingerprints(sql),
    before.rows,
    "Data changed since backup",
  );
  assert.equal(await roles(sql), before.roles);
  assert.equal(await readFile("supabase/migration-history/20261223000200/" + file, "utf8"), source);
  await sql.unsafe(source);
  await sql`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${file.slice(15, -4)},${[source]}::text[])`;
  await preserve(sql, before);
  assert.equal(
    (await sql`select count(*)::integer n from app.premium_ai_entitlements`)[0]
      .n,
    0,
  );
  assert.equal(
    (await sql`select count(*)::integer n from app.premium_ai_access_events`)[0]
      .n,
    0,
  );
  const [grants] =
    await sql`select has_function_privilege('app_runtime','app.current_premium_ai_access()','execute') reader,not has_function_privilege('app_runtime','app.set_premium_ai_access(uuid,uuid,uuid,uuid,integer,boolean,text,text)','execute') owner_only,(select bool_and(relrowsecurity and relforcerowsecurity and relowner='app_owner'::regrole) from pg_class where oid in('app.premium_ai_entitlements'::regclass,'app.premium_ai_access_events'::regclass)) rls`;
  assert.equal(grants.reader && grants.owner_only && grants.rls, true);
}
try {
  const initial = await identity(db);
  assert.equal(initial.database_name, "postgres");
  assert.equal(initial.port, 5432);
  const authority = (
    await db`select rolsuper or (rolcreatedb and rolcreaterole and rolbypassrls) owner from pg_roles where rolname=session_user`
  )[0];
  assert.equal(authority.owner, true);
  const versions = (await ledger(db)).map((r) => r.version),
    files = (await readdir("supabase/migration-history/20261223000200"))
      .filter((f) => /^\d{14}_.+\.sql$/.test(f))
      .sort();
  const beforeVersions = files
    .filter((f) => f < file)
    .map((f) => f.slice(0, 14));
  if (versions.includes(version)) {
    assert.deepEqual(
      versions,
      [...beforeVersions, version],
      "Only the reviewed premium migration may have been added",
    );
    const rows = await ledger(db);
    assert.deepEqual(
      rows.find((row) => row.version === version),
      { version, name: file.slice(15, -4), statements: [source] },
    );
    assert.equal(
      (
        await db`select to_regclass('app.premium_ai_entitlements') is not null present`
      )[0].present,
      true,
    );
    console.log(
      JSON.stringify({
        state: "already-installed",
        target,
        identity: initial,
        migration: file,
        sha256: sha(source),
        noChanges: true,
      }),
    );
  } else {
    assert.deepEqual(
      versions,
      beforeVersions,
      "Expected only the reviewed pre-premium local history; no broad migration or ledger repair",
    );
    assert.equal(
      (
        await db`select to_regprocedure('app.set_premium_ai_access(uuid,uuid,uuid,uuid,integer,boolean,text,text)') is null missing`
      )[0].missing,
      true,
    );
    const confirm = sha(
      JSON.stringify({
        target,
        identity: initial,
        version,
        source: sha(source),
        versions,
      }),
    );
    console.log(
      JSON.stringify({
        mode: apply ? "apply" : "check",
        target,
        identity: initial,
        migration: file,
        sha256: sha(source),
        confirmation: confirm,
        excluded: files.filter((f) => f > file).map((f) => f.slice(0, 14)),
      }),
    );
    if (!apply) process.exitCode = 0;
    else {
      assert.equal(
        args[2],
        confirm,
        "Confirmation does not match exact target/source/history",
      );
      const sockets = spawnSync(
        "lsof",
        ["-nP", "-iTCP:3100", "-sTCP:LISTEN", "-Fp"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      );
      assert.ok([0, 1].includes(sockets.status));
      assert.equal(
        sockets.stdout.trim(),
        "",
        "Local application must be idle before retained installation",
      );
      await mkdir(output, { recursive: true, mode: 0o700 });
      phase = "private backup";
      const before = await state(db),
        bytesBefore = storageHashes(),
        envBefore = await environment();
      await privateFile(
        "database.dump",
        docker([
          "pg_dump",
          "-U",
          "supabase_admin",
          "-d",
          "postgres",
          "--format=custom",
        ]),
      );
      await privateFile(
        "roles.sql",
        docker(["pg_dumpall", "-U", "supabase_admin", "--globals-only"]),
      );
      await privateFile(
        "storage.tar",
        execFileSync(
          "docker",
          [
            "exec",
            "--workdir",
            "/mnt",
            "supabase_storage_movx-club-local",
            "tar",
            "-cf",
            "-",
            ".",
          ],
          { maxBuffer: 256 * 1024 * 1024 },
        ),
      );
      if (envBefore) await privateFile("env.local.before", envBefore);
      await privateFile(
        "before.json",
        JSON.stringify(
          {
            identity: initial,
            sourceHash: sha(source),
            ...before,
            storage: bytesBefore,
          },
          null,
          2,
        ),
      );
      await privateFile("source.sql", source);
      assert.deepEqual(
        await state(db),
        before,
        "Target changed while making backup",
      );
      assert.deepEqual(storageHashes(), bytesBefore);
      phase = "populated restore proof";
      restoreName =
        "mov320_restore_" + randomUUID().replaceAll("-", "").slice(0, 12);
      assert.equal(
        (
          await db`select exists(select 1 from pg_database where datname=${restoreName}) value`
        )[0].value,
        false,
      );
      await privateFile(
        "recovery.json",
        JSON.stringify(
          {
            container,
            target,
            restoreDatabase: restoreName,
            owned: true,
            migration: file,
            phase,
          },
          null,
          2,
        ),
      );
      owned = true;
      docker([
        "createdb",
        "-U",
        "supabase_admin",
        "-O",
        "postgres",
        restoreName,
      ]);
      docker(
        [
          "pg_restore",
          "-U",
          "supabase_admin",
          "-d",
          restoreName,
          "--clean",
          "--if-exists",
          "--exit-on-error",
        ],
        await readFile(path.join(output, "database.dump")),
      );
      const restored = postgres(
        `postgresql://supabase_admin:postgres@127.0.0.1:55322/${restoreName}`,
        { max: 1, prepare: false, ssl: false, onnotice() {} },
      );
      try {
        assert.deepEqual(
          await state(restored),
          before,
          "Populated restore mismatch",
        );
      } finally {
        await restored.end({ timeout: 1 });
      }
      for (const item of bytesBefore) {
        const match = /^([0-9a-f]{64})\s+(.+)$/.exec(item);
        assert.ok(match);
        assert.equal(
          sha(
            execFileSync(
              "tar",
              ["-xOf", path.join(output, "storage.tar"), "--", match[2]],
              { maxBuffer: 64 * 1024 * 1024 },
            ),
          ),
          match[1],
        );
      }
      console.log(
        "PASS private populated database restore and archived Storage bytes",
      );
      phase = "actual-target SQL/ledger rollback proof";
      const rollback = Error("Intentional rollback");
      try {
        await db.begin(async (tx) => {
          assert.deepEqual(await identity(tx), initial);
          await install(tx, before);
          throw rollback;
        });
      } catch (e) {
        if (e !== rollback) throw e;
      }
      assert.deepEqual(await state(db), before);
      assert.equal(
        (
          await db`select to_regclass('app.premium_ai_entitlements') is null missing`
        )[0].missing,
        true,
      );
      assert.deepEqual(storageHashes(), bytesBefore);
      assert.deepEqual(await environment(), envBefore);
      console.log(
        "PASS actual-target atomic schema/ledger rollback; original data/roles unchanged",
      );
      phase = "atomic retained installation";
      await db.begin(async (tx) => {
        assert.deepEqual(await identity(tx), initial);
        await install(tx, before);
      });
      await preserve(db, before);
      const afterLedger = await ledger(db);
      assert.deepEqual(
        afterLedger.filter((r) => r.version !== version),
        before.ledger,
      );
      assert.deepEqual(
        afterLedger.find((r) => r.version === version),
        { version, name: file.slice(15, -4), statements: [source] },
      );
      const after = await fingerprints(db);
      assert.deepEqual(
        Object.keys(after)
          .filter((t) => !Object.hasOwn(before.rows, t))
          .sort(),
        ["app.premium_ai_access_events", "app.premium_ai_entitlements"],
      );
      assert.deepEqual(storageHashes(), bytesBefore);
      assert.deepEqual(await environment(), envBefore);
      await privateFile(
        "after.json",
        JSON.stringify(
          {
            identity: await identity(db),
            ...(await state(db)),
            storage: storageHashes(),
          },
          null,
          2,
        ),
      );
      await privateFile(
        "result.json",
        JSON.stringify(
          {
            state: "installed",
            target,
            version,
            sha256: sha(source),
            originalTables: Object.keys(before.rows).length,
            storageFiles: bytesBefore.length,
            noAccountGrant: true,
            environmentUnchanged: true,
          },
          null,
          2,
        ),
      );
      console.log(
        "PASS only315 SQL/ledger installed; original rows/functions/roles/Storage/environment preserved; no account grant",
      );
    }
  }
} catch (error) {
  try {
    await privateFile("private-error.txt", String(error.stack ?? error));
  } catch {}
  console.error(
    "Premium schema operation stopped during " +
      phase +
      ". No reset/repair was attempted; inspect private evidence and exact saved state before retry.",
  );
  process.exitCode = 1;
} finally {
  if (owned) {
    docker([
      "dropdb",
      "--if-exists",
      "--force",
      "-U",
      "supabase_admin",
      restoreName,
    ]);
    await privateFile(
      "recovery.json",
      JSON.stringify(
        {
          container,
          target,
          restoreDatabase: null,
          removed: restoreName,
          migration: file,
          phase,
        },
        null,
        2,
      ),
    );
    console.log("PASS exact owned restore database removed");
  }
  await db.end({ timeout: 1 });
}
