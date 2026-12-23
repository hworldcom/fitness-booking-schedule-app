// Only exact disposable databases and logins are writable.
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

const accountAccess = process.argv[2] === "--account-access";
assert.equal(process.argv.length, accountAccess ? 3 : 2);
assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const tag = randomUUID().replaceAll("-", "").slice(0, 12);
const output = `test-results/usd-ai-budget-database/${tag}`;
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
const usdMigration = "20261212000100_ai_usd_budget.sql";
const target = accountAccess
  ? "20261220000200_assistant_account_access.sql"
  : usdMigration;
const files = readdirSync("supabase/migration-history/20261223000200")
  .filter((f) => f.endsWith(".sql") && f <= usdMigration && f < target)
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
  reviewReference: "MOV-376-fixture",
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
const enroll = async (admin, premium = true) => {
  await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) select ${"shared-budget-" + randomUUID()},'Disposable shared budget catalogue','active','public',current_date,clock_timestamp(),clock_timestamp()+interval '365 days' where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
  const auth = randomUUID();
  await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)values(${auth},${`mov376-${auth}@example.test`},clock_timestamp(),false,false)`;
  const [r] =
    await admin`select * from app.enroll_application_identity(${auth}::uuid,'Budget fixture','Budget fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
  if (premium)
    await admin`select app.set_premium_ai_access(${r.identity_profile_id}::uuid,${r.identity_run_id}::uuid,${auth}::uuid,${randomUUID()}::uuid,0,true,'MOV-376 fixture','MOV-376')`;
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

async function usdContracts(name, urls) {
  const admin = connect(
      `postgresql://postgres:postgres@127.0.0.1:55322/${name}`,
    ),
    worker = connect(urls.app_ai_budget_worker),
    externalClient = connect(urls.external_a);
  try {
    const local = await enroll(admin, !accountAccess),
      external = {
        auth: randomUUID(),
        profile: randomUUID(),
        run: randomUUID(),
      },
      authority = (
        await admin`select authority_id from app.ai_budget_control`
      )[0].authority_id;
    const issuer = new URL(urls.external_a).username;
    await admin`insert into app.ai_budget_issuers(login_role) values(${issuer})`;
    const enableIssuer = async (enabled) => {
      if (accountAccess)
        await admin`update app.ai_budget_issuer_runs set enabled=${enabled} where login_role=${issuer} and run_id=${external.run}::uuid`;
      else
        await admin`update app.ai_budget_issuer_actors set enabled=${enabled} where login_role=${issuer}`;
    };
    if (accountAccess) {
      await admin`insert into app.ai_budget_issuer_runs(login_role,run_id,valid_until)
        values(${issuer},${external.run}::uuid,clock_timestamp()+interval '1 hour')`;
      await assert.rejects(
        externalClient`select * from app.ai_budget_issuer_runs`,
        denied(),
      );
      const readStatus = (client, value) =>
        context(
          client,
          value,
          (tx) => tx`select app.current_ai_budget_status() value`,
        );
      await assert.rejects(readStatus(externalClient, external), denied());
      await enableIssuer(true);
      await assert.rejects(
        readStatus(externalClient, { ...external, run: randomUUID() }),
        denied(),
      );
      const foreign = connect(urls.external_b);
      try {
        await assert.rejects(readStatus(foreign, external), denied());
      } finally {
        await foreign.end();
      }
      const runtime = connect(urls.app_runtime);
      try {
        await assert.rejects(
          readStatus(runtime, { ...local, auth: randomUUID() }),
          denied(),
        );
        const pending = (actor) =>
          context(
            runtime,
            actor,
            (tx) =>
              tx`select app.assistant_coach_command('pending',null,null,null) value`,
          );
        await assert.rejects(pending(local), denied());
        const coach = await enroll(admin, false);
        await context(runtime, coach, async (tx) => {
          await tx`select app.submit_owned_coach_application()`;
          await tx`select app.save_owned_coach_application_contact(0,'{"phoneNumber":"+493012345678","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}'::jsonb)`;
          await tx`select app.upsert_owned_coach_profile('Assistant fixture','A disposable coach for the command authority check.',array['Boxing'],'Europe/Berlin','hidden',null,'Disposable Berlin fixture',52.51,13.4,'manual',null)`;
        });
        await assert.rejects(pending(coach), denied());
        await admin`select app.review_coach_application(${coach.profile}::uuid,'pending','approved','Disposable account-access review','database-test','movx-identity-application-v1')`;
        assert.equal((await pending(coach))[0].value, null);
      } finally {
        await runtime.end();
      }
      pass(
        name +
          ": existing actor verification, isolated issuer/run opt-in and non-Premium coach journal",
      );
    } else {
      await admin`insert into app.ai_budget_issuer_actors(login_role,auth_user_id,profile_id,run_id,run_role,enabled,valid_until)
        values(${issuer},${external.auth},${external.profile},${external.run},'member',true,clock_timestamp()+interval '1 hour')`;
    }
    const basis = {
      ...policy(),
      provider: "openai",
      model: "gpt-6-luna",
      inputPerMillion: 0.1,
      outputPerMillion: 0.5,
      eurPerCurrencyUnit: 2,
      extrasMultiplierPpm: 2000000,
      monthlyOverheadNanoeur: 400000000,
    };
    let parent = await publish(admin, basis);
    const audioBasis = () => ({
      enabled: true,
      textPolicyId: parent,
      provider: "openai",
      model: "gpt-transcribe",
      tier: "standard",
      currency: "USD",
      features: "transcription-duration",
      pricePerMinute: 0.0045,
      fixedNanoeur: 0,
      validUntil: new Date(Date.now() + 3000000).toISOString(),
      reviewReference: "MOV-376 fixture",
    });
    const speechBasis = () => ({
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
      reviewReference: "MOV-376 fixture",
    });
    const publishAudio = async (value = audioBasis()) =>
      (
        await admin`select app.set_ai_audio_policy(${randomUUID()}::uuid,(select revision from app.ai_audio_control),${admin.json(value)}::jsonb) value`
      )[0].value.policyId;
    const publishSpeech = async (value = speechBasis()) =>
      (
        await admin`select app.set_ai_speech_policy(${randomUUID()}::uuid,(select revision from app.ai_speech_control),${admin.json(value)}::jsonb) value`
      )[0].value.policyId;
    let ap = await publishAudio(),
      sp = await publishSpeech();
    const audioOp = randomUUID(),
      speechOp = randomUUID();
    await context(
      worker,
      local,
      (tx) =>
        tx`select app.reserve_ai_audio_budget(${audioOp}::uuid,${authority}::uuid,${ap}::uuid,'shared-test',${"a".repeat(64)},5000)`,
    );
    await worker`select app.settle_ai_audio_budget(${audioOp}::uuid,${authority}::uuid,${worker.json({ final: true, provider: "openai", model: "gpt-transcribe", tier: "standard", currency: "USD", features: "transcription-duration", requestId: randomUUID(), seconds: 5 })}::jsonb)`;
    await context(
      externalClient,
      external,
      (tx) =>
        tx`select app.reserve_ai_speech_budget(${speechOp}::uuid,${authority}::uuid,${sp}::uuid,'shared-test',${"b".repeat(64)})`,
    );
    await externalClient`select app.settle_ai_speech_budget(${speechOp}::uuid,${authority}::uuid,null)`;
    const history =
      await admin`select jsonb_build_object('text',(select jsonb_agg(to_jsonb(x)) from app.ai_budget_reservations x),
      'audio',(select jsonb_agg(to_jsonb(x)) from app.ai_audio_reservations x),
      'speech',(select jsonb_agg(to_jsonb(x)) from app.ai_speech_reservations x),
      'months',(select jsonb_agg(to_jsonb(x)) from app.ai_budget_months x)) value`;
    const activation = randomUUID();
    await assert.rejects(
      worker`select app.enable_ai_budget_usd(${activation}::uuid,${authority}::uuid)`,
      denied(),
    );
    await assert.rejects(
      admin`select app.enable_ai_budget_usd(${activation}::uuid,${randomUUID()}::uuid)`,
      denied(),
    );
    await admin`select app.enable_ai_budget_usd(${activation}::uuid,${authority}::uuid)`;
    await admin`select app.enable_ai_budget_usd(${activation}::uuid,${authority}::uuid)`;
    await assert.rejects(
      admin`select app.enable_ai_budget_usd(${randomUUID()}::uuid,${authority}::uuid)`,
      denied("40001"),
    );
    assert.deepEqual(
      await admin`select jsonb_build_object('text',(select jsonb_agg(to_jsonb(x)) from app.ai_budget_reservations x),
      'audio',(select jsonb_agg(to_jsonb(x)) from app.ai_audio_reservations x),
      'speech',(select jsonb_agg(to_jsonb(x)) from app.ai_speech_reservations x),
      'months',(select jsonb_agg(to_jsonb(x)) from app.ai_budget_months x)) value`,
      history,
    );
    const totals = async () =>
      (
        await admin`select app.ai_budget_usd_totals(app.ai_budget_period(clock_timestamp())) value`
      )[0].value;
    let amount = await totals();
    assert.equal(amount.currency, "USD");
    assert.equal(amount.spentNanoUsd, "375000");
    assert.equal(amount.carryoverNanoUsd, "100000000");
    assert.equal(Number(amount.reservedNanoUsd) >= 45875200, true);
    assert.equal(Number(amount.remainingNanoUsd) > 4800000000, true);
    pass(
      name +
        ": activation preserves EUR history, includes old unknowns/carryover, and prices five seconds instead of a minute",
    );
    for (const role of [
      "app_ai_budget_worker",
      "app_runtime",
      "anon",
      "authenticated",
      "service_role",
    ]) {
      const client = connect(urls[role]);
      try {
        await assert.rejects(
          client`select * from app.ai_budget_token_details`,
          denied(),
        );
        await assert.rejects(
          client`select app.ai_budget_usd_totals(current_date)`,
          denied(),
        );
        await assert.rejects(
          client`update app.ai_budget_currency_control set currency='EUR'`,
          denied(),
        );
        await assert.rejects(
          client`select app.ai_budget_usd_committed(current_date)`,
          denied(),
        );
      } finally {
        await client.end();
      }
    }
    const cacheOp = randomUUID();
    await context(
      worker,
      local,
      (tx) =>
        tx`select app.reserve_ai_budget(${cacheOp}::uuid,${authority}::uuid,${parent}::uuid,'shared-test',1000,100)`,
    );
    const usage = {
      final: true,
      provider: "openai",
      model: "gpt-6-luna",
      tier: "standard",
      currency: "USD",
      requestId: randomUUID(),
      inputTokens: 1000,
      outputTokens: 100,
      cachedInputTokens: 600,
      cacheWriteInputTokens: 200,
    };
    const before = await totals();
    await worker`select app.settle_ai_budget_with_cache(${cacheOp}::uuid,${authority}::uuid,${worker.json(usage)}::jsonb)`;
    amount = await totals();
    assert.equal(
      Number(amount.spentNanoUsd) - Number(before.spentNanoUsd),
      101000,
    );
    await worker`select app.settle_ai_budget_with_cache(${cacheOp}::uuid,${authority}::uuid,${worker.json(usage)}::jsonb)`;
    assert.deepEqual(await totals(), amount);
    await assert.rejects(
      externalClient`select app.settle_ai_budget_with_cache(${cacheOp}::uuid,${authority}::uuid,${externalClient.json({ ...usage, cachedInputTokens: 0 })}::jsonb)`,
      denied(),
    );
    await assert.rejects(
      worker`select app.settle_ai_budget_with_cache(${cacheOp}::uuid,${authority}::uuid,${worker.json({ ...usage, cachedInputTokens: 0 })}::jsonb)`,
      denied("40001"),
    );
    await assert.rejects(
      admin`delete from app.ai_budget_token_details where operation_id=${cacheOp}`,
      denied("P0001"),
    );
    const invalidCache = randomUUID();
    await context(
      worker,
      local,
      (tx) =>
        tx`select app.reserve_ai_budget(${invalidCache}::uuid,${authority}::uuid,${parent}::uuid,'shared-test',1000,100)`,
    );
    const heldForInvalid = (await totals()).reservedNanoUsd;
    assert.equal(
      (
        await worker`select app.settle_ai_budget_with_cache(${invalidCache}::uuid,${authority}::uuid,${worker.json({ ...usage, requestId: randomUUID(), cachedInputTokens: "600" })}::jsonb) value`
      )[0].value.state,
      "unknown",
    );
    assert.equal((await totals()).reservedNanoUsd, heldForInvalid);
    await worker`select app.settle_ai_budget_with_cache(${invalidCache}::uuid,${authority}::uuid,${worker.json({ ...usage, requestId: randomUUID() })}::jsonb)`;
    assert.equal(
      (
        await admin`select app.ai_budget_usd_cost('text',${admin.json(basis)}::jsonb,272001,100,0,0,0,0,true) cost`
      )[0].cost,
      "68075250",
    );
    await assert.rejects(
      reserveText(externalClient, local, authority, parent),
      denied(),
    );
    await enableIssuer(false);
    await assert.rejects(
      reserveText(externalClient, external, authority, parent),
      denied(),
    );
    const speechUsage = {
      final: true,
      provider: "openai",
      model: "gpt-realtime-2.1-mini",
      tier: "standard",
      currency: "USD",
      features: "speech-tokens",
      requestId: randomUUID(),
      inputTokens: 10,
      textTokens: 10,
      audioTokens: 10,
    };
    const heldBefore = Number((await totals()).reservedNanoUsd);
    await externalClient`select app.settle_ai_speech_budget(${speechOp}::uuid,${authority}::uuid,${externalClient.json(speechUsage)}::jsonb)`;
    assert.equal(
      heldBefore - Number((await totals()).reservedNanoUsd),
      45875200,
    );
    assert.equal(
      (
        await admin`select app.ai_budget_usd_committed((app.ai_budget_period(clock_timestamp())+interval '1 month')::date) n`
      )[0].n,
      "0",
    );
    pass(
      name +
        ": exact cache arithmetic/replay, private financial authority, revoked issuer settlement and month isolation",
    );
    await enableIssuer(true);
    const overrunOp = randomUUID();
    await context(
      worker,
      local,
      (tx) =>
        tx`select app.reserve_ai_speech_budget(${overrunOp}::uuid,${authority}::uuid,${sp}::uuid,'shared-test',${"e".repeat(64)})`,
    );
    parent = await publish(admin, {
      ...policy(),
      inputPerMillion: 600000,
      outputPerMillion: 600000,
      eurPerCurrencyUnit: 2,
      extrasMultiplierPpm: 2000000,
    });
    ap = await publishAudio({ ...audioBasis(), pricePerMinute: 1.2 });
    sp = await publishSpeech({
      ...speechBasis(),
      inputPerMillion: 20,
      textOutputPerMillion: 2.4,
      audioOutputPerMillion: 500,
    });
    const attempts = [];
    for (let i = 0; i < 6; i++)
      for (const [client, actor] of [
        [worker, local],
        [externalClient, external],
      ])
        for (const kind of ["text", "audio", "speech"]) {
          attempts.push(
            context(client, actor, async (tx) => {
              const op = randomUUID();
              return (
                kind === "text"
                  ? await tx`select app.reserve_ai_budget(${op}::uuid,${authority}::uuid,${parent}::uuid,'shared-test',1,1) value`
                  : kind === "audio"
                    ? await tx`select app.reserve_ai_audio_budget(${op}::uuid,${authority}::uuid,${ap}::uuid,'shared-test',${"c".repeat(64)},30000) value`
                    : await tx`select app.reserve_ai_speech_budget(${op}::uuid,${authority}::uuid,${sp}::uuid,'shared-test',${"d".repeat(64)}) value`
              )[0].value;
            }),
          );
        }
    const results = await Promise.all(attempts);
    assert.equal(results.filter((x) => x.sendAllowed).length, 4);
    assert.equal(
      Number(
        (
          await admin`select app.ai_budget_usd_committed(app.ai_budget_period(clock_timestamp())) n`
        )[0].n,
      ) <= 5000000000,
      true,
    );
    assert.equal(
      (
        await admin`select spent_nanoeur+reserved_nanoeur+overhead_nanoeur>5000000000 above_old_limit from app.ai_budget_months`
      )[0].above_old_limit,
      true,
    );
    await assert.rejects(
      publish(admin, { ...policy(), currency: "EUR" }),
      denied("22023"),
    );
    await publish(admin, { enabled: false });
    assert.equal(
      (
        await context(
          worker,
          local,
          (tx) => tx`select app.current_ai_budget_status() value`,
        )
      )[0].value.state,
      "unavailable",
    );
    assert.equal(
      (await admin`select app.ai_budget_uses_usd() active`)[0].active,
      true,
    );
    await worker`select app.settle_ai_speech_budget(${overrunOp}::uuid,${authority}::uuid,${worker.json({ ...speechUsage, requestId: randomUUID(), inputTokens: 8193 })}::jsonb)`;
    assert.equal(
      (await admin`select suspended from app.ai_budget_control`)[0].suspended,
      true,
    );
    pass(
      name +
        ": 36 concurrent mixed-channel/local/external attempts share USD5; EUR guard is replaced, disable cannot reopen EUR",
    );
  } finally {
    await Promise.all([admin.end(), worker.end(), externalClient.end()]);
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
  for (const mode of accountAccess
    ? ["fresh", "upgrade"]
    : ["fresh", "upgrade", "text", "audio", "speech"]) {
    const name = `mov376_${randomUUID().replaceAll("-", "").slice(0, 12)}_${mode === "upgrade" ? "upgrade" : "fresh"}`;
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
      const login = `mov376_${role.replace("app_", "")}_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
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
    if (mode === "fresh") {
      const url = new URL(
        `postgresql://postgres:postgres@127.0.0.1:55322/${name}`,
      );
      url.searchParams.set(
        "options",
        "-c app.current_run_id=00000000-0000-0000-0000-000000000000 -c app.current_profile_id=00000000-0000-0000-0000-000000000000 -c app.current_auth_user_id=00000000-0000-0000-0000-000000000000 -c app.current_run_role=member",
      );
      const lint = execFileSync(
        "node_modules/.bin/supabase",
        [
          "db",
          "lint",
          "--db-url",
          url.href,
          "--schema",
          "app",
          "--fail-on",
          "none",
          "--output",
          "json",
        ],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          maxBuffer: 16777216,
        },
      );
      save("schema-lint.json", lint);
      const parsed = JSON.parse(lint),
        results = Array.isArray(parsed) ? parsed : parsed.results;
      assert.ok(Array.isArray(results));
      assert.ok(
        results.every((r) => r.issues.every((i) => i.level !== "error")),
        "SQL lint errors",
      );
      assert.ok(
        results
          .filter((r) =>
            /ai_budget_(uses_usd|usd_|token_details)|enable_ai_budget_usd|settle_ai_budget_with_cache/.test(
              r.function,
            ),
          )
          .every((r) => r.issues.length === 0),
        "New USD helper lint findings",
      );
      pass(
        "new USD financial helpers and all application functions have no SQL lint errors",
      );
    }
    const after = rows(name);
    for (const [t, v] of Object.entries(before)) assert.equal(after[t], v, t);
    assert.equal(
      Object.keys(after).length,
      Object.keys(before).length + (accountAccess ? 1 : 3),
    );
    assert.equal(query("postgres", rolesSql), roleState);
    const changed = accountAccess
      ? [
          "reserve_ai_budget",
          "reserve_ai_audio_budget",
          "reserve_ai_speech_budget",
          "current_ai_budget_status",
          "ai_budget_financial_actor_valid",
          "assistant_coach_command",
        ]
      : [
          "reserve_ai_budget",
          "reserve_ai_audio_budget",
          "reserve_ai_speech_budget",
          "settle_ai_budget",
          "settle_ai_audio_budget",
          "settle_ai_speech_budget",
          "current_ai_budget_status",
          "set_ai_budget_policy",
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
    if (mode === "fresh" || mode === "upgrade") await usdContracts(name, urls);
    else {
      const sourceFile = `tests/database/ai-${mode === "text" ? "budget" : mode === "audio" ? "audio-budget" : "speech-budget"}.test.ts`;
      const testFile = output + "/" + mode + "-regression.test.ts";
      writeFileSync(
        testFile,
        readFileSync(sourceFile, "utf8").replaceAll(
          mode === "text" ? "mov316" : mode === "audio" ? "mov340" : "mov347",
          "mov376",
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
    "USD-budget rehearsal failed; private diagnostic saved at " + output,
  );
  process.exitCode = 1;
} finally {
  for (const db of [...databases]) {
    docker(["dropdb", "-U", "supabase_admin", db]);
    databases.splice(databases.indexOf(db), 1);
    manifest();
  }
  for (const login of [...logins]) {
    assert.match(login, /^mov376_[a-z_]+_[a-f0-9]{12}$/);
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
