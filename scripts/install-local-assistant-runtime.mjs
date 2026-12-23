// MOV-323: four unchanged migrations and one restricted local LOGIN, AI remains off.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  lstat,
  open,
  rename,
} from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";
import postgres from "postgres";
import {
  assertLocalSupabaseConfiguration,
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
} from "./lib/local-supabase-project.mjs";
import { verifiedDatabaseFingerprints } from "./lib/database-fingerprints.mjs";
import {
  assistantInstallFiles,
  assistantInstallTables,
  installHash,
  objectHash,
  parseAssistantInstallArgs,
  assistantHistory,
  assistantConfirmation,
  assertOriginalAuthority,
  assertPopulatedRestore,
  assertWorkerPorts,
} from "./lib/local-assistant-install.mjs";

const target = "127.0.0.1:55322/postgres";
const options = {
  max: 1,
  prepare: false,
  ssl: false,
  onnotice() {},
  connect_timeout: 5,
  connection: {
    statement_timeout: 90000,
    application_name: "mov323-installer",
  },
};
const db = postgres("postgresql://supabase_admin:postgres@" + target, options);
const quoted = (value) => '"' + value.replaceAll('"', '""') + '"';
const docker = (parameters, input) =>
  execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...parameters],
    { input, maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] },
  );
let directory,
  attemptDirectory,
  manifest,
  attempt,
  phase = "read-only preflight",
  ownedRestore = false;

async function privateWrite(filename, value, exclusive = false) {
  const name = exclusive ? filename : filename + ".tmp";
  const handle = await open(name, exclusive ? "wx" : "w", 0o600);
  try {
    await handle.writeFile(value);
    await handle.sync();
  } finally {
    await handle.close();
  }
  if (!exclusive) await rename(name, filename);
  const parent = await open(path.dirname(filename), "r");
  try {
    await parent.sync();
  } finally {
    await parent.close();
  }
}
const saveAttempt = () =>
  privateWrite(
    path.join(attemptDirectory, "recovery.json"),
    JSON.stringify(attempt, null, 2),
  );
async function assertPrivateDirectory(name) {
  const info = await lstat(name);
  assert.ok(
    info.isDirectory() && !info.isSymbolicLink() && (info.mode & 0o077) === 0,
    "Run directory must be private and real",
  );
}
async function privateRead(name) {
  const info = await lstat(name);
  assert.ok(
    info.isFile() && !info.isSymbolicLink() && (info.mode & 0o077) === 0,
    "Run file must be private and real",
  );
  return readFile(name, "utf8");
}
async function environment() {
  try {
    return await readFile(".env.local");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}
function assertDisabled(env) {
  assert.notEqual(
    process.env.MOVX_ASSISTANT_ENABLED,
    "true",
    "Assistant must remain disabled",
  );
  assert.notEqual(
    parseEnv(env?.toString() ?? "").MOVX_ASSISTANT_ENABLED,
    "true",
    "Local assistant must remain disabled",
  );
}
function containerIdentity() {
  const [info] = JSON.parse(
    execFileSync("docker", ["inspect", container], { encoding: "utf8" }),
  );
  assert.equal(info.Name, "/" + container);
  assert.equal(
    info.Config.Labels["com.supabase.cli.project"],
    "movx-club-local",
  );
  assert.deepEqual(
    info.NetworkSettings.Ports["5432/tcp"].map((p) => p.HostPort),
    ["55322"],
  );
  assert.equal(info.State.Running, true);
  return { container: info.Id, project: "movx-club-local" };
}
async function identity(sql) {
  const [row] =
    await sql`select (select system_identifier::text from pg_control_system()) cluster,
    (select oid::text from pg_database where datname=current_database()) databaseId,
    current_database() database,inet_server_port() port`;
  const inside = JSON.parse(
    docker([
      "psql",
      "-X",
      "-qAt",
      "-U",
      "supabase_admin",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "begin transaction read only; select jsonb_build_object('cluster',(select system_identifier::text from pg_control_system()),'databaseid',(select oid::text from pg_database where datname=current_database()),'database',current_database(),'port',5432); commit;",
    ])
      .toString()
      .trim(),
  );
  assert.deepEqual(
    { ...row },
    inside,
    "Loopback connection does not reach the inspected Docker database",
  );
  return { ...containerIdentity(), ...row };
}
const fingerprintQuery = `select jsonb_object_agg(name,hash) value from (select schemaname||'.'||tablename name,(xpath('/table/row/hash/text()',query_to_xml(format('select md5(coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text)::text,''[]'')) hash from %I.%I x',schemaname,tablename),false,false,'')))[1]::text hash from pg_tables where schemaname='app' or schemaname='auth' or(schemaname='storage' and tablename in('buckets','objects'))) hashes;`;
async function state(sql) {
  const rows = JSON.parse(
    verifiedDatabaseFingerprints(
      JSON.stringify((await sql.unsafe(fingerprintQuery))[0].value),
    ),
  );
  const routines = (
    await sql`select jsonb_agg(jsonb_build_object('name',p.oid::regprocedure::text,'owner',p.proowner,
    'acl',p.proacl,'config',p.proconfig,'security',p.prosecdef,'volatility',p.provolatile,'sourceHash',md5(p.prosrc))
    order by p.oid::regprocedure::text) value from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app'`
  )[0].value;
  const roles = (
    await sql`select jsonb_object_agg(rolname,md5(to_jsonb(r)::text)) value from pg_authid r`
  )[0].value;
  const members = (
    await sql`select jsonb_build_object('role',role.rolname,'member',member.rolname,'admin',m.admin_option,
    'record',to_jsonb(m)) value from pg_auth_members m join pg_roles role on role.oid=m.roleid
    join pg_roles member on member.oid=m.member order by role.rolname,member.rolname,m.grantor`
  ).map((r) => r.value);
  const ledger = (
    await sql`select version,name,statements from supabase_migrations.schema_migrations order by version`
  ).map((r) => ({ ...r }));
  const relations = (
    await sql`select jsonb_build_object('name',n.nspname||'.'||c.relname,'owner',c.relowner,
    'acl',c.relacl,'rls',c.relrowsecurity,'forced',c.relforcerowsecurity) value from pg_class c
    join pg_namespace n on n.oid=c.relnamespace where n.nspname='app' and c.relkind in('r','p','S','v') order by c.relname`
  ).map((r) => r.value);
  const policies = (
    await sql`select to_jsonb(p) value from pg_policies p where schemaname='app'
    order by tablename,policyname`
  ).map((r) => r.value);
  return { rows, routines, roles, members, ledger, relations, policies };
}
async function effectiveRelationAcl(sql) {
  return (
    await sql`select n.nspname||'.'||c.relname name,pg_get_userbyid(a.grantor) grantor,
    case when a.grantee=0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end grantee,a.privilege_type,a.is_grantable
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    cross join lateral aclexplode(coalesce(c.relacl,acldefault(case when c.relkind='S' then 'S'::"char" else 'r'::"char" end,c.relowner))) a
    where n.nspname='app' and c.relkind in('r','p','S','v')
    order by name,grantor,grantee,a.privilege_type,a.is_grantable`
  ).map((r) => ({ ...r }));
}
function preserve(before, after, login = null) {
  for (const [name, hash] of Object.entries(before.rows))
    assert.equal(after.rows[name], hash, "Original data changed: " + name);
  for (const item of before.routines)
    assert.deepEqual(
      after.routines.find((r) => r.name === item.name),
      item,
      "Original routine changed: " + item.name,
    );
  for (const item of before.relations)
    assert.deepEqual(
      after.relations.find((r) => r.name === item.name),
      item,
      "Original relation authority changed: " + item.name,
    );
  for (const item of before.policies)
    assert.deepEqual(
      after.policies.find(
        (p) =>
          p.tablename === item.tablename && p.policyname === item.policyname,
      ),
      item,
      "Original policy changed",
    );
  assertOriginalAuthority(before, after, login);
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
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  )
    .trim()
    .split("\n")
    .filter(Boolean)
    .sort();
}
async function assertIdle(sql) {
  const sockets = spawnSync(
    "lsof",
    ["-nP", "-iTCP:3100", "-sTCP:LISTEN", "-Fp"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  assert.ok([0, 1].includes(sockets.status));
  assert.equal(
    sockets.stdout.trim(),
    "",
    "Local application listener must be stopped before installation",
  );
  const active =
    await sql`select pid from pg_stat_activity where datname='postgres' and pid<>pg_backend_pid()
    and backend_type='client backend' and usename not in('supabase_storage_admin','supabase_auth_admin')`;
  assert.equal(
    active.length,
    0,
    "Other application/admin SQL sessions must be idle and disconnected",
  );
}
async function verifyInstalled(sql, before, credential) {
  const after = await state(sql);
  preserve(before, after, credential.login);
  assert.deepEqual(
    Object.keys(after.rows)
      .filter((t) => !Object.hasOwn(before.rows, t))
      .sort(),
    assistantInstallTables,
  );
  const [control] =
    await sql`select authority_id::text authority,policy_id,revision,suspended from app.ai_budget_control where singleton`;
  assert.ok(
    control &&
      control.policy_id === null &&
      control.revision === 0 &&
      !control.suspended,
    "Budget authority must be unused and disabled",
  );
  assert.equal(
    (await sql`select count(*)::integer n from app.ai_budget_control`)[0].n,
    1,
  );
  for (const table of assistantInstallTables.filter(
    (t) => t !== "app.ai_budget_control",
  ))
    assert.equal(
      (
        await sql.unsafe(
          "select count(*)::integer n from " +
            table.split(".").map(quoted).join("."),
        )
      )[0].n,
      0,
      "New ledger/commands must be empty",
    );
  const [rls] =
    await sql`select bool_and(c.relrowsecurity and c.relforcerowsecurity and c.relowner='app_owner'::regrole) ok
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname||'.'||c.relname=any(${assistantInstallTables}::text[])`;
  assert.equal(rls.ok, true);
  const [role] =
    await sql`select not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls and rolcanlogin and rolinherit ok
    from pg_roles where rolname=${credential.login}`;
  assert.equal(role?.ok, true);
  const [worker] =
    await sql`select not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls and not rolcanlogin and not rolinherit ok
    from pg_roles where rolname='app_ai_budget_worker'`;
  assert.equal(worker?.ok, true);
  const permitted = (
    await sql`select p.oid::regprocedure::text name from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='app' and has_function_privilege(${credential.login},p.oid,'execute') order by 1`
  ).map((r) => r.name);
  assertWorkerPorts(permitted, before.routines);
  const [ambient] =
    await sql`select count(*)::integer n from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where n.nspname='app' and p.proname in('valid_coach_website_text','valid_coach_website_content')
    and a.grantee=0 and a.privilege_type='EXECUTE'`;
  assert.equal(
    ambient.n,
    2,
    "The two pure validators must be existing PUBLIC privileges",
  );
  const rawAccess =
    await sql`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in('app','auth') and c.relkind in('r','p','v','m')
    and has_table_privilege(${credential.login},c.oid,'select,insert,update,delete,truncate,references,trigger')`;
  assert.equal(
    rawAccess.length,
    0,
    "Worker must have no ordinary app/Auth table privileges",
  );
  const [runtime] =
    await sql`select has_function_privilege('app_runtime','app.current_ai_budget_status()','execute') reader,
    has_function_privilege('app_runtime','app.assistant_coach_command(text,uuid,text,jsonb)','execute') commands,
    not has_function_privilege('app_runtime','app.reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint)','execute') no_reserve,
    not has_function_privilege('app_runtime','app.set_ai_budget_policy(uuid,integer,jsonb)','execute') no_owner,
    not has_table_privilege('app_runtime','app.assistant_coach_commands','select,insert,update,delete') private_journal,
    not has_table_privilege('app_runtime','app.ai_budget_control','select,insert,update,delete') private_budget`;
  assert.ok(Object.values(runtime).every((v) => v === true));
  const newRoutines = after.routines.filter(
    (r) => !before.routines.some((old) => old.name === r.name),
  );
  assert.ok(newRoutines.length > 0);
  for (const routine of newRoutines) {
    const [owner] =
      await sql`select pg_get_userbyid(${routine.owner}::oid) name`;
    assert.equal(
      owner.name,
      routine.name === "app.assistant_invitation_token()"
        ? "postgres"
        : "app_owner",
    );
    for (const principal of [
      "anon",
      "authenticated",
      "service_role",
      "app_notification_worker",
      "app_media_worker",
      "app_calendar_worker",
    ])
      assert.equal(
        (
          await sql`select has_function_privilege(${principal},${routine.name},'execute') allowed`
        )[0].allowed,
        false,
      );
  }
  for (const table of assistantInstallTables)
    assert.equal(
      (
        await sql`select has_table_privilege('app_runtime',${table},'select,insert,update,delete,truncate') allowed`
      )[0].allowed,
      false,
    );
  return { after, authority: control.authority };
}
async function install(sql, before, sources, credential) {
  await sql.unsafe(
    "set local lock_timeout='5s';set local statement_timeout='90s';lock table supabase_migrations.schema_migrations in access exclusive mode",
  );
  for (const name of Object.keys(before.rows).sort())
    await sql.unsafe(
      "lock table " + name.split(".").map(quoted).join(".") + " in share mode",
    );
  assert.deepEqual(await state(sql), before, "Target changed since backup");
  for (const item of sources.slice(-4)) {
    assert.equal(
      await readFile("supabase/migration-history/20261223000200/" + item.file, "utf8"),
      item.source,
      "Migration source changed",
    );
    await sql.unsafe(item.source);
    await sql`insert into supabase_migrations.schema_migrations(version,name,statements)
      values(${item.file.slice(0, 14)},${item.file.slice(15, -4)},${[item.source]}::text[])`;
  }
  assert.match(credential.login, /^mov323_budget_[0-9a-f]{24}$/);
  assert.match(credential.password, /^[0-9a-f]{64}$/);
  await sql.unsafe(
    `create role ${quoted(credential.login)} login inherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls password '${credential.password}'`,
  );
  await sql.unsafe("grant app_ai_budget_worker to " + quoted(credential.login));
  const result = await verifyInstalled(sql, before, credential);
  assert.equal(assistantHistory(result.after.ledger, sources), "installed");
  // Exercise actual restricted execution and permission errors using transaction savepoints.
  await sql.unsafe("set local role " + quoted(credential.login));
  assert.equal(
    (
      await sql`select app.ai_budget_policy_terms(${result.authority}::uuid,${randomUUID()}::uuid,'local') value`
    )[0].value,
    null,
  );
  for (const query of [
    "select * from app.profiles",
    "select * from auth.users",
    "select * from app.assistant_coach_commands",
    "select app.set_premium_ai_access(null,null,null,null,0,true,'installation proof','MOV-323')",
    "select app.set_ai_budget_policy(null,0,'{}')",
  ]) {
    await assert.rejects(
      sql.savepoint((tx) => tx.unsafe(query)),
      (error) => error.code === "42501",
    );
  }
  await sql.unsafe("reset role");
  const [actor] =
    await sql`select e.auth_user_id::text auth,e.profile_id::text profile,e.run_id::text run,p.role
    from app.premium_ai_entitlements e join app.demo_run_participants p using(run_id,profile_id)
    where e.enabled order by e.run_id,e.profile_id limit 1`;
  assert.ok(
    actor,
    "Expected the preserved original premium assignment for disabled readiness proof",
  );
  await sql`select set_config('app.current_auth_user_id',${actor.auth},true),set_config('app.current_profile_id',${actor.profile},true),
    set_config('app.current_run_id',${actor.run},true),set_config('app.current_run_role',${actor.role},true)`;
  await sql.unsafe("set local role app_runtime");
  assert.equal(
    (await sql`select app.current_ai_budget_status() value`)[0].value.state,
    "unavailable",
  );
  await sql.unsafe("reset role");
  return result;
}
async function rollbackProof(sql, before, sources, credential) {
  const sentinel = Error("MOV-323 intentional rollback");
  await assert.rejects(
    sql.begin(async (tx) => {
      await install(tx, before, sources, credential);
      throw sentinel;
    }),
    (error) => error === sentinel,
  );
  assert.deepEqual(
    await sql.begin("read only", (tx) => state(tx)),
    before,
    "SQL/ledger/role rollback mismatch",
  );
}
async function verifyCredential(credential) {
  const worker = postgres(credential.url, options);
  try {
    await worker.begin("read only", async (tx) => {
      assert.equal(
        (await tx`select current_user value`)[0].value,
        credential.login,
      );
      for (const name of [
        "app.profiles",
        "auth.users",
        "app.ai_budget_control",
        "app.assistant_coach_commands",
      ])
        await assert.rejects(
          tx.savepoint((s) => s.unsafe("select * from " + name)),
          (error) => error.code === "42501",
        );
    });
  } finally {
    await worker.end({ timeout: 1 });
  }
}

try {
  const args = parseAssistantInstallArgs(process.argv.slice(2));
  assertLocalSupabaseConfiguration(
    await readFile("supabase/config.toml", "utf8"),
  );
  const sources = [];
  for (const file of (await readdir("supabase/migration-history/20261223000200"))
    .filter((f) => /^\d{14}_.+\.sql$/.test(f))
    .sort()) {
    const source = await readFile("supabase/migration-history/20261223000200/" + file, "utf8");
    assert.equal(
      installHash(source),
      installHash(
        execFileSync("git", ["show", "HEAD:supabase/migration-history/20261223000200/" + file]),
      ),
      "Migration must match committed reviewed source",
    );
    sources.push({ file, source });
  }
  const envBefore = await environment();
  assertDisabled(envBefore);
  const initial = await db.begin("read only", async (tx) => ({
    identity: await identity(tx),
    state: await state(tx),
  }));
  assert.equal(initial.identity.database, "postgres");
  assert.equal(initial.identity.port, 5432);
  const history = assistantHistory(initial.state.ledger, sources);
  const baselineLedger = initial.state.ledger.slice(0, 70);
  const confirmation = assistantConfirmation(
    initial.identity,
    baselineLedger,
    sources,
  );
  let credential;
  if (args.run) {
    directory = path.resolve("test-results/local-assistant-install", args.run);
    await assertPrivateDirectory(directory);
    manifest = JSON.parse(await privateRead(path.join(directory, "run.json")));
    credential = JSON.parse(
      await privateRead(path.join(directory, "credential.json")),
    );
    assert.equal(manifest.run, args.run);
    assert.equal(
      manifest.confirmation,
      confirmation,
      "Saved run does not match target/source/history",
    );
    assert.deepEqual(manifest.identity, initial.identity);
    assert.equal(manifest.credentialHash, objectHash(credential));
    assert.match(credential.login, /^mov323_budget_[0-9a-f]{24}$/);
    assert.match(credential.password, /^[0-9a-f]{64}$/);
    assert.equal(
      credential.url,
      `postgresql://${credential.login}:${credential.password}@${target}`,
    );
  }
  console.log(
    JSON.stringify({
      mode: args.apply ? "apply" : "check",
      state: history,
      target,
      identity: initial.identity,
      confirmation,
      migrations: sources
        .slice(-4)
        .map((s) => ({ file: s.file, sha256: installHash(s.source) })),
      run: args.run,
    }),
  );
  if (history === "installed") {
    assert.ok(
      manifest,
      "Installed cohort requires --run <saved UUID>; never create or rotate a replacement credential",
    );
    if (args.apply)
      assert.equal(args.confirm, confirmation, "Confirmation mismatch");
    const before = JSON.parse(
      await privateRead(path.join(directory, "baseline.json")),
    );
    await db.begin("read only", (tx) =>
      verifyInstalled(tx, before, credential),
    );
    await verifyCredential(credential);
    console.log(
      "PASS exact installed retry verified read-only; no SQL, role, credential or configuration changes",
    );
  } else {
    assert.equal(
      initial.state.roles.app_ai_budget_worker,
      undefined,
      "Unexpected pre-existing worker role; stop competing rehearsals and inspect",
    );
    assert.ok(
      assistantInstallTables.every(
        (t) => !Object.hasOwn(initial.state.rows, t),
      ),
      "Unjournaled cohort objects",
    );
    if (credential)
      assert.equal(
        initial.state.roles[credential.login],
        undefined,
        "Partial worker installation",
      );
    if (args.apply) {
      assert.equal(
        args.confirm,
        confirmation,
        "Confirmation mismatch; no writes authorized",
      );
      assert.equal(
        (await db`select pg_try_advisory_lock(323,20261130) locked`)[0].locked,
        true,
        "Another installer holds the lock",
      );
      await assertIdle(db);
      if (!manifest) {
        const run = randomUUID();
        directory = path.resolve("test-results/local-assistant-install", run);
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await assertPrivateDirectory(directory);
        credential = {
          login: "mov323_budget_" + randomBytes(12).toString("hex"),
          password: randomBytes(32).toString("hex"),
        };
        credential.url = `postgresql://${credential.login}:${credential.password}@${target}`;
        manifest = {
          run,
          target,
          identity: initial.identity,
          confirmation,
          credentialHash: objectHash(credential),
          sources: sources.map((s) => ({
            file: s.file,
            sha256: installHash(s.source),
          })),
          createdAt: new Date().toISOString(),
        };
        await privateWrite(
          path.join(directory, "credential.json"),
          JSON.stringify(credential),
          true,
        );
        await privateWrite(
          path.join(directory, "baseline.json"),
          JSON.stringify(initial.state),
          true,
        );
        await privateWrite(
          path.join(directory, "run.json"),
          JSON.stringify(manifest, null, 2),
          true,
        );
      } else {
        assert.deepEqual(
          initial.state,
          JSON.parse(await privateRead(path.join(directory, "baseline.json"))),
          "Saved baseline changed; no automatic retry",
        );
        for (const entry of await readdir(directory))
          if (entry.startsWith("attempt-")) {
            const prior = JSON.parse(
              await privateRead(path.join(directory, entry, "recovery.json")),
            );
            assert.equal(
              (
                await db`select exists(select 1 from pg_database where datname=${prior.restoreDatabase}) present`
              )[0].present,
              false,
              "Recorded restore database still exists; inspect exact manifest before cleanup/retry",
            );
          }
      }
      console.log(
        JSON.stringify({
          privateRun: directory,
          recovery: "--check --run " + manifest.run,
        }),
      );
      const before = initial.state,
        bytesBefore = storageHashes();
      attemptDirectory = path.join(directory, "attempt-" + randomUUID());
      await mkdir(attemptDirectory, { mode: 0o700 });
      const restoreDatabase =
        "mov323_restore_" + randomBytes(12).toString("hex");
      assert.equal(
        (
          await db`select exists(select 1 from pg_database where datname=${restoreDatabase}) present`
        )[0].present,
        false,
      );
      attempt = {
        container,
        target,
        restoreDatabase,
        run: manifest.run,
        phase: "backup",
        owned: true,
        cleanup: "not-created",
      };
      await saveAttempt();
      phase = "private backup";
      await privateWrite(
        path.join(attemptDirectory, "database.dump"),
        docker([
          "pg_dump",
          "-U",
          "supabase_admin",
          "-d",
          "postgres",
          "--format=custom",
        ]),
        true,
      );
      await privateWrite(
        path.join(attemptDirectory, "roles.sql"),
        docker(["pg_dumpall", "-U", "supabase_admin", "--globals-only"]),
        true,
      );
      await privateWrite(
        path.join(attemptDirectory, "storage.tar"),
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
        true,
      );
      if (envBefore)
        await privateWrite(
          path.join(attemptDirectory, "env.local.before"),
          envBefore,
          true,
        );
      await privateWrite(
        path.join(attemptDirectory, "storage-hashes.json"),
        JSON.stringify(bytesBefore),
        true,
      );
      for (const item of sources.slice(-4))
        await privateWrite(
          path.join(attemptDirectory, item.file),
          item.source,
          true,
        );
      assert.deepEqual(
        await db.begin("read only", (tx) => state(tx)),
        before,
        "Target changed during backup",
      );
      assert.deepEqual(storageHashes(), bytesBefore);
      assert.deepEqual(await environment(), envBefore);
      phase = attempt.phase = "populated restore proof";
      attempt.cleanup = "pending";
      await saveAttempt();
      docker([
        "createdb",
        "-U",
        "supabase_admin",
        "-O",
        "postgres",
        restoreDatabase,
      ]);
      ownedRestore = true;
      docker(
        [
          "pg_restore",
          "-U",
          "supabase_admin",
          "-d",
          restoreDatabase,
          "--clean",
          "--if-exists",
          "--exit-on-error",
        ],
        await readFile(path.join(attemptDirectory, "database.dump")),
      );
      const restored = postgres(
        `postgresql://supabase_admin:postgres@127.0.0.1:55322/${restoreDatabase}`,
        options,
      );
      try {
        const restoredBefore = await restored.begin("read only", (tx) =>
          state(tx),
        );
        assertPopulatedRestore(
          before,
          restoredBefore,
          await db.begin("read only", (tx) => effectiveRelationAcl(tx)),
          await restored.begin("read only", (tx) => effectiveRelationAcl(tx)),
        );
        await rollbackProof(restored, restoredBefore, sources, credential);
      } finally {
        await restored.end({ timeout: 1 });
      }
      for (const item of bytesBefore) {
        const match = /^([0-9a-f]{64})\s+(.+)$/.exec(item);
        assert.ok(match);
        assert.equal(
          installHash(
            execFileSync(
              "tar",
              [
                "-xOf",
                path.join(attemptDirectory, "storage.tar"),
                "--",
                match[2],
              ],
              { maxBuffer: 64 * 1024 * 1024 },
            ),
          ),
          match[1],
        );
      }
      console.log(
        "PASS private populated DB/Auth restore, archived Storage bytes and populated SQL/ledger/role rollback",
      );
      phase = attempt.phase = "actual-target rollback proof";
      await saveAttempt();
      assert.deepEqual(await identity(db), initial.identity);
      await assertIdle(db);
      await rollbackProof(db, before, sources, credential);
      assert.deepEqual(storageHashes(), bytesBefore);
      assert.deepEqual(await environment(), envBefore);
      console.log(
        "PASS actual-target SQL/ledger/LOGIN rollback; original data and authority unchanged",
      );
      phase = attempt.phase = "atomic retained installation";
      await saveAttempt();
      await assertIdle(db);
      assert.deepEqual(await identity(db), initial.identity);
      const result = await db.begin((tx) =>
        install(tx, before, sources, credential),
      );
      await verifyCredential(credential);
      assert.deepEqual(storageHashes(), bytesBefore);
      assert.deepEqual(await environment(), envBefore);
      assertDisabled(await environment());
      await privateWrite(
        path.join(attemptDirectory, "after.json"),
        JSON.stringify(result.after),
        true,
      );
      await privateWrite(
        path.join(attemptDirectory, "result.json"),
        JSON.stringify(
          {
            state: "installed",
            target,
            authority: result.authority,
            migrations: assistantInstallFiles,
            originalTables: Object.keys(before.rows).length,
            storageFiles: bytesBefore.length,
            authorityDisabled: true,
            noAccountChanges: true,
            environmentUnchanged: true,
            workerLogin: credential.login,
            credentialFile: path.join(directory, "credential.json"),
          },
          null,
          2,
        ),
        true,
      );
      phase = attempt.phase = "installed and verified";
      await saveAttempt();
      console.log(
        "PASS exactly four migrations (70→74), one restricted LOGIN; original data/roles/Storage/environment preserved; AI disabled",
      );
    }
  }
} catch (error) {
  if (attemptDirectory) {
    try {
      await privateWrite(
        path.join(attemptDirectory, "private-error.txt"),
        String(error.stack ?? error),
      );
    } catch {}
  }
  console.error(
    "Assistant schema operation stopped during " +
      phase +
      ". No reset/repair was attempted. " +
      (directory
        ? "Inspect private run " +
          directory +
          "; exact --check --run recovery is read-only."
        : "Verify arguments, exact local history, disabled configuration and source; no credential or backup was created."),
  );
  process.exitCode = 1;
} finally {
  if (ownedRestore) {
    try {
      assert.match(attempt.restoreDatabase, /^mov323_restore_[0-9a-f]{24}$/);
      docker([
        "dropdb",
        "--if-exists",
        "--force",
        "-U",
        "supabase_admin",
        attempt.restoreDatabase,
      ]);
      attempt.cleanup = "removed";
      await saveAttempt();
      console.log("PASS exact owned restore database removed");
    } catch {
      console.error(
        "Exact restore cleanup failed; preserve the private recovery manifest.",
      );
      process.exitCode = 1;
    }
  }
  await db.end({ timeout: 1 });
}
