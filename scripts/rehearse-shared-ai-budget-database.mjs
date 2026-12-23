// MOV-371: only exact disposable databases/logins are writable; no hosted target.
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

assert.equal(process.argv.length, 2);
assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const tag = randomUUID().replaceAll("-", "").slice(0, 12);
const output = `test-results/shared-ai-budget-database/${tag}`;
mkdirSync(output, { recursive: true, mode: 0o700 });
const databases = [],
  logins = [],
  auxiliaryRoles = [],
  checks = [];
const save = (name, value) =>
  writeFileSync(
    `${output}/${name}`,
    typeof value === "string" ? value : JSON.stringify(value, null, 2),
    { mode: 0o600 },
  );
const manifest = () =>
  save("recovery.json", { container, databases, logins, auxiliaryRoles });
const pass = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const lit = (s) => "'" + String(s).replaceAll("'", "''") + "'";
const docker = (args, input) =>
  execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...args],
    {
      input,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 128 * 1024 * 1024,
    },
  );
const query = (db, sql) => {
  assert.ok(db === "postgres" || databases.includes(db), "Unowned database");
  return docker(
    [
      "psql",
      "-X",
      "-qAt",
      "-U",
      "supabase_admin",
      "-d",
      db,
      "-v",
      "ON_ERROR_STOP=1",
      "--single-transaction",
    ],
    sql,
  );
};
const rowSql =
  "select jsonb_object_agg(name,h) from(select schemaname||'.'||tablename name,(xpath('/row/h/text()',query_to_xml(format('select md5(coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text)::text,''[]'')) h from %I.%I x',schemaname,tablename),false,true,'')))[1]::text h from pg_tables where schemaname in('app','auth','storage'))s;";
const rows = (db) =>
  JSON.parse(
    verifiedDatabaseFingerprints(
      query(db, "set transaction read only;" + rowSql).trim(),
    ),
  );
const rolesSql =
  "select md5(jsonb_agg(to_jsonb(r)order by oid)::text) from pg_authid r;";
const catalogSql =
  "select jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure::text,'source',p.prosrc,'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'security',p.prosecdef)order by p.oid::regprocedure::text)from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app';";
const baseline = rows("postgres"),
  priorRoles = query("postgres", rolesSql);
if (
  query(
    "postgres",
    "select exists(select 1 from pg_roles where rolname='app_ai_budget_worker')",
  ).trim() === "f"
)
  auxiliaryRoles.push("app_ai_budget_worker");
const target = "20261210000100_ai_shared_authority.sql";
const files = readdirSync("supabase/migration-history/20261223000200")
  .filter((f) => f.endsWith(".sql") && f < target)
  .sort();
const migration = readFileSync("supabase/migration-history/20261223000200/" + target, "utf8");
const connect = (url) =>
  postgres(url, {
    max: 12,
    prepare: false,
    onnotice() {},
    connection: { statement_timeout: 10000 },
  });
const policy = () => ({
  enabled: true,
  environment: "shared-test",
  provider: "fixture",
  model: "fixture-text",
  tier: "standard",
  currency: "USD",
  features: "text-tokens",
  inputPerMillion: 0.2,
  outputPerMillion: 0.4,
  eurPerCurrencyUnit: 1,
  extrasMultiplierPpm: 1000000,
  fixedNanoeur: 0,
  monthlyOverheadNanoeur: 0,
  validUntil: new Date(Date.now() + 3600000).toISOString(),
  reviewReference: "MOV-371-fixture",
  fxReference: "fixture",
  extrasReference: "fixture",
  fundingReference: "no-funding",
  topologyReference: "single-shared-authority",
});
const context = (client, actor, fn) =>
  client.begin(async (tx) => {
    await tx`select set_config('app.current_auth_user_id',${actor.auth},true),set_config('app.current_profile_id',${actor.profile},true),set_config('app.current_run_id',${actor.run},true),set_config('app.current_run_role','member',true)`;
    return fn(tx);
  });
const enroll = async (admin) => {
  await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) select ${"shared-budget-" + randomUUID()},'Disposable shared budget catalogue','active','public',current_date,clock_timestamp(),clock_timestamp()+interval '365 days' where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
  const auth = randomUUID();
  await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)values(${auth},${`mov371-${auth}@example.test`},clock_timestamp(),false,false)`;
  const [r] =
    await admin`select * from app.enroll_application_identity(${auth}::uuid,'Budget fixture','Budget fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
  await admin`select app.set_premium_ai_access(${r.identity_profile_id}::uuid,${r.identity_run_id}::uuid,${auth}::uuid,${randomUUID()}::uuid,0,true,'MOV-371 fixture','MOV-371')`;
  return { auth, profile: r.identity_profile_id, run: r.identity_run_id };
};
const publish = async (admin, value = policy()) =>
  (
    await admin`select app.set_ai_budget_policy(${randomUUID()}::uuid,(select revision from app.ai_budget_control),${admin.json(value)}::jsonb) value`
  )[0].value.policyId;
const reserveText = (client, actor, authority, pid, op = randomUUID()) =>
  context(
    client,
    actor,
    async (tx) =>
      (
        await tx`select app.reserve_ai_budget(${op}::uuid,${authority}::uuid,${pid}::uuid,'shared-test',100,100) value`
      )[0].value,
  );
const denied =
  (code = "42501") =>
  (e) =>
    e instanceof postgres.PostgresError && e.code === code;

async function externalContracts(name, urls) {
  const admin = connect(
      `postgresql://postgres:postgres@127.0.0.1:55322/${name}`,
    ),
    worker = connect(urls.app_ai_budget_worker),
    a = connect(urls.external_a),
    b = connect(urls.external_b);
  try {
    const local = await enroll(admin),
      external = {
        auth: randomUUID(),
        profile: randomUUID(),
        run: randomUUID(),
      },
      other = { auth: randomUUID(), profile: randomUUID(), run: randomUUID() };
    const authority = (
      await admin`select authority_id from app.ai_budget_control`
    )[0].authority_id;
    let parent = await publish(admin);
    for (const [url, actor] of [
      [urls.external_a, external],
      [urls.external_b, other],
    ]) {
      const login = new URL(url).username;
      await admin`insert into app.ai_budget_issuers(login_role)values(${login})`;
      await admin`insert into app.ai_budget_issuer_actors(login_role,auth_user_id,profile_id,run_id,run_role,enabled,valid_until)values(${login},${actor.auth},${actor.profile},${actor.run},'member',true,clock_timestamp()+interval '1 hour')`;
    }
    assert.equal(
      (
        await admin`select count(*) n from app.profiles where id=${external.profile}`
      )[0].n,
      "0",
    );
    assert.equal(
      (await reserveText(worker, local, authority, parent)).sendAllowed,
      true,
    );
    assert.equal(
      (await reserveText(a, external, authority, parent)).sendAllowed,
      true,
    );
    assert.equal(
      (
        await context(
          a,
          external,
          (tx) => tx`select app.current_ai_budget_status() value`,
        )
      )[0].value.state,
      "ready",
    );
    pass(
      name +
        ": local and actual external UUIDs share status/admission without copying app identities",
    );
    for (const actor of [
      local,
      { ...external, run: randomUUID() },
      { ...external, profile: randomUUID() },
      { ...external, auth: randomUUID() },
    ])
      await assert.rejects(reserveText(a, actor, authority, parent), denied());
    for (const table of [
      "ai_budget_months",
      "ai_budget_issuers",
      "ai_budget_issuer_actors",
      "ai_budget_issuer_operations",
      "profiles",
    ])
      await assert.rejects(a.unsafe("select * from app." + table), denied());
    await assert.rejects(
      a`select app.set_ai_budget_policy(${randomUUID()}::uuid,0,'{"enabled":false}'::jsonb)`,
      denied(),
    );
    assert.equal(
      (
        await a`select pg_has_role(session_user,'app_runtime','MEMBER') value`
      )[0].value,
      false,
    );
    pass(
      name +
        ": registered external login cannot spoof local/foreign actors, read domain/finance rows or configure prices",
    );
    const op = randomUUID(),
      reserved = await reserveText(a, external, authority, parent, op);
    assert.equal(reserved.sendAllowed, true);
    assert.equal(
      (await reserveText(a, external, authority, parent, op)).sendAllowed,
      false,
    );
    await assert.rejects(
      reserveText(b, other, authority, parent, op),
      denied(),
    );
    await assert.rejects(
      b`select app.settle_ai_budget(${op}::uuid,${authority}::uuid,null)`,
      denied(),
    );
    await assert.rejects(
      a`select app.settle_ai_audio_budget(${op}::uuid,${authority}::uuid,null)`,
      denied(),
    );
    await admin`update app.ai_budget_issuer_actors set enabled=false where login_role=${new URL(urls.external_a).username}`;
    await assert.rejects(reserveText(a, external, authority, parent), denied());
    assert.equal(
      (await reserveText(a, external, authority, parent, op)).sendAllowed,
      false,
    );
    await a`select app.settle_ai_budget(${op}::uuid,${authority}::uuid,null)`;
    assert.equal(
      (
        await admin`select count(*) n from app.ai_budget_unknowns where operation_id=${op}`
      )[0].n,
      "1",
    );
    const usage = {
      final: true,
      provider: "fixture",
      model: "fixture-text",
      tier: "standard",
      currency: "USD",
      requestId: "mov371-" + randomUUID(),
      inputTokens: 10,
      outputTokens: 10,
    };
    assert.equal(
      (
        await a`select app.settle_ai_budget(${op}::uuid,${authority}::uuid,${a.json(usage)}::jsonb) value`
      )[0].value.state,
      "settled",
    );
    const spent = (
      await admin`select spent_nanoeur from app.ai_budget_months`
    )[0].spent_nanoeur;
    await a`select app.settle_ai_budget(${op}::uuid,${authority}::uuid,${a.json(usage)}::jsonb)`;
    assert.equal(
      (await admin`select spent_nanoeur from app.ai_budget_months`)[0]
        .spent_nanoeur,
      spent,
    );
    await assert.rejects(
      admin`delete from app.ai_budget_issuers where login_role=${new URL(urls.external_a).username}`,
      denied("P0001"),
    );
    await assert.rejects(
      admin`delete from app.ai_budget_issuer_operations where operation_id=${op}`,
      denied("P0001"),
    );
    pass(
      name +
        ": exact retries never resend; foreign settlement denied, revoked actor settles once and unknown/issuer history survives",
    );
    await admin`update app.ai_budget_issuer_actors set enabled=true,valid_until=created_at+interval '1 microsecond' where login_role=${new URL(urls.external_a).username}`;
    await assert.rejects(reserveText(a, external, authority, parent), denied());
    await admin`update app.ai_budget_issuer_actors set valid_until=clock_timestamp()+interval '1 hour' where login_role=${new URL(urls.external_a).username}`;
    const totals = (
      await admin`select spent_nanoeur,reserved_nanoeur from app.ai_budget_months`
    )[0];
    parent = await publish(admin, {
      ...policy(),
      fixedNanoeur: 40000000,
      monthlyOverheadNanoeur:
        5000000000 -
        Number(totals.spent_nanoeur) -
        Number(totals.reserved_nanoeur) -
        60000000,
    });
    const audio = {
      enabled: true,
      textPolicyId: parent,
      provider: "openai",
      model: "gpt-transcribe",
      tier: "standard",
      currency: "USD",
      features: "transcription-duration",
      pricePerMinute: 0.0045,
      fixedNanoeur: 40000000,
      validUntil: new Date(Date.now() + 3000000).toISOString(),
      reviewReference: "MOV-371 fixture",
    };
    const speech = {
      enabled: true,
      textPolicyId: parent,
      provider: "openai",
      model: "gpt-realtime-2.1-mini",
      tier: "standard",
      currency: "USD",
      features: "speech-tokens",
      inputPerMillion: 0.6,
      textOutputPerMillion: 2.4,
      audioOutputPerMillion: 20,
      fixedNanoeur: 0,
      validUntil: new Date(Date.now() + 3000000).toISOString(),
      reviewReference: "MOV-371 fixture",
    };
    const ap = (
      await admin`select app.set_ai_audio_policy(${randomUUID()}::uuid,(select revision from app.ai_audio_control),${admin.json(audio)}::jsonb) value`
    )[0].value.policyId;
    const sp = (
      await admin`select app.set_ai_speech_policy(${randomUUID()}::uuid,(select revision from app.ai_speech_control),${admin.json(speech)}::jsonb) value`
    )[0].value.policyId;
    const attempts = [];
    for (let i = 0; i < 4; i++)
      for (const [client, actor] of [
        [worker, local],
        [a, external],
        [b, other],
      ])
        for (const channel of ["text", "audio", "speech"])
          attempts.push(
            context(client, actor, async (tx) => {
              const operation = randomUUID();
              return channel === "text"
                ? (
                    await tx`select app.reserve_ai_budget(${operation}::uuid,${authority}::uuid,${parent}::uuid,'shared-test',100,100) value`
                  )[0].value
                : channel === "audio"
                  ? (
                      await tx`select app.reserve_ai_audio_budget(${operation}::uuid,${authority}::uuid,${ap}::uuid,'shared-test',${"a".repeat(64)},30000) value`
                    )[0].value
                  : (
                      await tx`select app.reserve_ai_speech_budget(${operation}::uuid,${authority}::uuid,${sp}::uuid,'shared-test',${"b".repeat(64)}) value`
                    )[0].value;
            }),
          );
    const results = await Promise.all(attempts);
    assert.equal(results.filter((x) => x.sendAllowed).length, 1);
    assert.equal(
      (
        await admin`select spent_nanoeur+reserved_nanoeur+overhead_nanoeur<=5000000000 safe from app.ai_budget_months`
      )[0].safe,
      true,
    );
    pass(
      name +
        ": 36 concurrent local/two-issuer text/audio/speech attempts cannot exceed one EUR5 month",
    );
  } finally {
    await Promise.all([admin.end(), worker.end(), a.end(), b.end()]);
  }
}

manifest();
try {
  const infrastructure = docker([
    "pg_dump",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
    "--schema-only",
  ]);
  for (const mode of ["fresh", "upgrade", "text", "audio", "speech"]) {
    const name = `mov371_${randomUUID().replaceAll("-", "").slice(0, 12)}_${mode === "upgrade" ? "upgrade" : "fresh"}`;
    assert.equal(
      query(
        "postgres",
        `select exists(select 1 from pg_database where datname=${lit(name)})`,
      ).trim(),
      "f",
    );
    databases.push(name);
    manifest();
    docker(["createdb", "-U", "supabase_admin", "-O", "postgres", name]);
    query(name, infrastructure + "\nDROP SCHEMA app CASCADE;");
    for (const file of files)
      query(name, readFileSync("supabase/migration-history/20261223000200/" + file, "utf8"));
    if (mode === "upgrade")
      query(name, readFileSync("supabase/seed.sql", "utf8"));
    const urls = {};
    for (const role of [
      "app_runtime",
      "app_ai_budget_worker",
      "anon",
      "authenticated",
      "service_role",
      "external_a",
      "external_b",
    ]) {
      const login = `mov371_${role.replace("app_", "")}_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
        password = randomUUID();
      assert.equal(
        query(
          "postgres",
          `select exists(select 1 from pg_roles where rolname=${lit(login)})`,
        ).trim(),
        "f",
      );
      logins.push(login);
      manifest();
      query(
        name,
        `create role ${login} login password ${lit(password)} nosuperuser nocreatedb nocreaterole noreplication nobypassrls inherit in role ${role.startsWith("external") ? "app_ai_budget_worker" : role}`,
      );
      urls[role] = `postgresql://${login}:${password}@127.0.0.1:55322/${name}`;
    }
    if (mode === "upgrade") {
      const admin = connect(
          `postgresql://postgres:postgres@127.0.0.1:55322/${name}`,
        ),
        worker = connect(urls.app_ai_budget_worker);
      try {
        const actor = await enroll(admin),
          pid = await publish(admin),
          authority = (
            await admin`select authority_id from app.ai_budget_control`
          )[0].authority_id;
        await reserveText(worker, actor, authority, pid);
      } finally {
        await admin.end();
        await worker.end();
      }
    }
    const before = rows(name),
      catalog = query(name, catalogSql),
      roleState = query("postgres", rolesSql);
    query(name, "begin;" + migration + "rollback;");
    assert.deepEqual(rows(name), before);
    assert.equal(query(name, catalogSql), catalog);
    assert.equal(query("postgres", rolesSql), roleState);
    query(name, migration);
    const after = rows(name);
    for (const [t, v] of Object.entries(before)) assert.equal(after[t], v, t);
    assert.equal(Object.keys(after).length, Object.keys(before).length + 3);
    assert.equal(query("postgres", rolesSql), roleState);
    const changed = [
      "reserve_ai_budget",
      "reserve_ai_audio_budget",
      "reserve_ai_speech_budget",
      "settle_ai_budget",
      "settle_ai_audio_budget",
      "settle_ai_speech_budget",
      "current_ai_budget_status",
    ];
    const finalCatalog = JSON.parse(query(name, catalogSql));
    for (const f of JSON.parse(catalog)) {
      const next = finalCatalog.find((x) => x.signature === f.signature);
      assert.ok(next);
      const expected = { ...f };
      if (
        changed.some((n) => f.signature.startsWith("app." + n + "(")) ||
        changed.some((n) => f.signature.startsWith(n + "("))
      )
        expected.source = next.source;
      if (f.signature.includes("current_ai_budget_status"))
        expected.acl = next.acl;
      assert.deepEqual(next, expected, f.signature);
    }
    pass(
      mode +
        ": fresh/populated migration, rollback/reapply, original rows/roles/function authority preserved",
    );
    if (mode === "fresh" || mode === "upgrade")
      await externalContracts(name, urls);
    else {
      const sourceFile = `tests/database/ai-${mode === "text" ? "budget" : mode === "audio" ? "audio-budget" : "speech-budget"}.test.ts`;
      const testFile = output + "/" + mode + "-regression.test.ts";
      writeFileSync(
        testFile,
        readFileSync(sourceFile, "utf8").replaceAll(
          mode === "text" ? "mov316" : mode === "audio" ? "mov340" : "mov347",
          "mov371",
        ),
      );
      const result = execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--conditions=react-server",
          "--test",
          "--test-concurrency=1",
          testFile,
        ],
        {
          env: {
            ...process.env,
            DATABASE_TEST_URL: `postgresql://postgres:postgres@127.0.0.1:55322/${name}`,
            AI_BUDGET_TEST_URLS: JSON.stringify(
              Object.fromEntries(
                Object.entries(urls).filter(([r]) => !r.startsWith("external")),
              ),
            ),
            AI_BUDGET_TEST_VALIDITY_DAYS: "30",
            AI_SPEECH_TEST_PHASE: "after",
          },
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          maxBuffer: 32 * 1024 * 1024,
        },
      );
      save(mode + "-regression.log", result);
      assert.doesNotMatch(result, /# SKIP|ℹ skipped [1-9]/);
      pass(
        mode +
          ": existing financial SQL regression passes against shared-authority migration",
      );
    }
  }
  save("results.json", { passed: true, checks });
} catch (error) {
  save(
    "failure.private.log",
    String(error.stack ?? error) + "\n" + String(error.stderr ?? ""),
  );
  console.error(
    "Shared-authority rehearsal failed; private diagnostic saved at " + output,
  );
  process.exitCode = 1;
} finally {
  for (const db of [...databases]) {
    docker(["dropdb", "-U", "supabase_admin", db]);
    databases.splice(databases.indexOf(db), 1);
    manifest();
  }
  for (const login of [...logins]) {
    assert.match(login, /^mov371_[a-z_]+_[a-f0-9]{12}$/);
    query("postgres", `drop role ${login}`);
    logins.splice(logins.indexOf(login), 1);
    manifest();
  }
  for (const role of [...auxiliaryRoles]) {
    assert.equal(role, "app_ai_budget_worker");
    query("postgres", "drop role app_ai_budget_worker");
    auxiliaryRoles.splice(auxiliaryRoles.indexOf(role), 1);
    manifest();
  }
  assert.deepEqual(rows("postgres"), baseline);
  assert.equal(query("postgres", rolesSql), priorRoles);
  pass(
    "exact scratch cleanup and unchanged retained application/Auth/Storage/role credentials",
  );
}
