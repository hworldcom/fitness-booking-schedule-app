import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const url = process.env.DATABASE_TEST_URL;
const allowed =
  !!url &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov340_[a-f0-9]{12}_(fresh|upgrade)$/.test(
    url,
  );
const code = (expected: string) => (e: unknown) =>
  e instanceof postgres.PostgresError && e.code === expected;
type Actor = { auth: string; profile: string; run: string };
type Policy = Record<string, string | number | boolean>;
test(
  "audio duration and text share one conservative global budget",
  { skip: !allowed },
  async (t) => {
    const urls = JSON.parse(process.env.AI_BUDGET_TEST_URLS!) as Record<
      string,
      string
    >;
    for (const value of Object.values(urls)) {
      const parsed = new URL(value);
      assert.equal(parsed.hostname, "127.0.0.1");
      assert.equal(parsed.port, "55322");
      assert.equal(parsed.pathname, new URL(url!).pathname);
      assert.match(parsed.username, /^mov340_[a-z_]+_[a-f0-9]{12}$/);
    }
    const connect = (value: string) =>
      postgres(value, {
        max: 12,
        prepare: false,
        onnotice() {},
        connection: { statement_timeout: 10000 },
      });
    const admin = connect(url!),
      clients = Object.fromEntries(
        Object.entries(urls).map(([role, value]) => [role, connect(value)]),
      );
    const worker = clients.app_ai_budget_worker;
    const work = <T>(
      client: postgres.Sql,
      actor: Actor,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) =>
      client.begin(async (tx) => {
        await tx`select set_config('app.current_auth_user_id',${actor.auth},true),set_config('app.current_profile_id',${actor.profile},true),set_config('app.current_run_id',${actor.run},true),set_config('app.current_run_role','member',true)`;
        return fn(tx);
      }) as Promise<T>;
    const control = async () =>
      (await admin`select * from app.ai_budget_control`)[0];
    const audioControl = async () =>
      (await admin`select * from app.ai_audio_control`)[0];
    const base = (): Policy => ({
      enabled: true,
      environment: "local-test",
      provider: "fixture",
      model: "fixture-text",
      tier: "standard",
      currency: "USD",
      features: "text-tokens",
      inputPerMillion: 0.2,
      outputPerMillion: 0.4,
      eurPerCurrencyUnit: 2,
      extrasMultiplierPpm: 2000000,
      fixedNanoeur: 0,
      monthlyOverheadNanoeur: 0,
      validUntil: new Date(Date.now() + 3600000).toISOString(),
      reviewReference: "fixture-review",
      fxReference: "fixture-fx",
      extrasReference: "fixture-extras",
      fundingReference: "fixture-no-funding",
      topologyReference: "fixture-single-environment",
    });
    const publish = async (config: Policy) =>
      (
        await admin`select app.set_ai_budget_policy(${randomUUID()}::uuid,${(await control()).revision},${admin.json(config)}::jsonb) value`
      )[0].value.policyId as string;
    const audioBase = (parent: string): Policy => ({
      enabled: true,
      textPolicyId: parent,
      provider: "fixture",
      model: "fixture-transcribe",
      tier: "standard",
      currency: "USD",
      features: "transcription-duration",
      pricePerMinute: 0.0045,
      fixedNanoeur: 0,
      validUntil: new Date(Date.now() + 3000000).toISOString(),
      reviewReference: "fixture-audio-review",
    });
    const publishAudio = async (
      config: Policy,
      operation: string = randomUUID(),
      revision?: number,
    ) =>
      (
        await admin`select app.set_ai_audio_policy(${operation}::uuid,${revision ?? (await audioControl()).revision},${admin.json(config)}::jsonb) value`
      )[0].value as { policyId: string; revision: number };
    const enroll = async (premium = true): Promise<Actor> => {
      const auth = randomUUID();
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov340-${auth}@example.test`},clock_timestamp(),false,false)`;
      const [r] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Audio budget fixture','Audio budget fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
      const actor = {
        auth,
        profile: r.identity_profile_id as string,
        run: r.identity_run_id as string,
      };
      if (premium)
        await admin`select app.set_premium_ai_access(${actor.profile}::uuid,${actor.run}::uuid,${auth}::uuid,${randomUUID()}::uuid,0,true,'Disposable audio budget fixture','MOV-340 fixture')`;
      return actor;
    };
    let authority = "",
      parent = "",
      policy = "";
    const reserve = async (
      actor: Actor,
      operation: string = randomUUID(),
      digest = "a".repeat(64),
      duration = 2500,
      policyId = policy,
      environment = "local-test",
      auth = authority,
    ) =>
      (
        await work(
          worker,
          actor,
          (tx) =>
            tx`select app.reserve_ai_audio_budget(${operation}::uuid,${auth}::uuid,${policyId}::uuid,${environment},${digest},${duration}) value`,
        )
      )[0].value;
    const reserveText = async (
      actor: Actor,
      operation: string = randomUUID(),
      input = 1,
      output = 1,
    ) =>
      (
        await work(
          worker,
          actor,
          (tx) =>
            tx`select app.reserve_ai_budget(${operation}::uuid,${authority}::uuid,${parent}::uuid,'local-test',${input},${output}) value`,
        )
      )[0].value;
    const usage = (seconds = 2.5, requestId: string = randomUUID()) => ({
      final: true,
      provider: "fixture",
      model: "fixture-transcribe",
      tier: "standard",
      currency: "USD",
      features: "transcription-duration",
      requestId,
      seconds,
    });
    const settle = async (op: string, value: unknown) =>
      (
        await worker`select app.settle_ai_audio_budget(${op}::uuid,${authority}::uuid,${worker.json(value as postgres.JSONValue)}::jsonb) value`
      )[0].value;
    const textUsage = (requestId: string = randomUUID()) => ({
      final: true,
      provider: "fixture",
      model: "fixture-text",
      tier: "standard",
      currency: "USD",
      requestId,
      inputTokens: 1,
      outputTokens: 1,
    });
    const settleText = async (op: string, value: unknown) =>
      (
        await worker`select app.settle_ai_budget(${op}::uuid,${authority}::uuid,${worker.json(value as postgres.JSONValue)}::jsonb) value`
      )[0].value;
    const month = async () =>
      (
        await admin`select * from app.ai_budget_months where period=app.ai_budget_period(clock_timestamp())`
      )[0];
    const total = (m: postgres.Row) =>
      BigInt(m.spent_nanoeur) +
      BigInt(m.reserved_nanoeur) +
      BigInt(m.overhead_nanoeur);
    try {
      authority = (await control()).authority_id;
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) select ${"audio-budget-" + randomUUID()},'Disposable audio catalogue','active','public',current_date,clock_timestamp(),clock_timestamp()+interval '365 days' where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
      const first = await enroll(),
        second = await enroll(),
        ordinary = await enroll(false);
      parent = await publish(base());
      if (process.env.AI_AUDIO_TEST_PHASE === "prior") {
        const op = randomUUID();
        assert.equal((await reserveText(first, op)).sendAllowed, true);
        assert.equal((await settleText(op, textUsage())).state, "settled");
        return;
      }
      assert.equal((await audioControl()).policy_id, null);
      await t.test(
        "installation is closed and owner/worker/runtime authority is separate",
        async () => {
          assert.equal(
            (
              await worker`select app.ai_audio_policy_terms(${authority}::uuid,${randomUUID()}::uuid,'local-test') value`
            )[0].value,
            null,
          );
          for (const client of Object.values(clients)) {
            await assert.rejects(
              client`select * from app.ai_audio_policies`,
              code("42501"),
            );
            await assert.rejects(
              client`select app.set_ai_audio_policy(${randomUUID()}::uuid,0,'{"enabled":false}'::jsonb)`,
              code("42501"),
            );
          }
          for (const [role, client] of Object.entries(clients))
            if (role !== "app_ai_budget_worker") {
              await assert.rejects(
                client`select app.ai_audio_policy_terms(${authority}::uuid,${randomUUID()}::uuid,'local-test')`,
                code("42501"),
              );
              await assert.rejects(
                client`select app.reserve_ai_audio_budget(${randomUUID()}::uuid,${authority}::uuid,${randomUUID()}::uuid,'local-test',${"a".repeat(64)},1000)`,
                code("42501"),
              );
            }
          const invalidPolicies: Policy[] = [
            { features: "text-tokens" },
            { pricePerMinute: 0 },
            { pricePerMinute: 0.000000001 },
            { textPolicyId: randomUUID() },
            { currency: "EUR" },
            { validUntil: "2000-01-01T00:00:00Z" },
            { extra: "actor" },
          ];
          for (const patch of invalidPolicies)
            await assert.rejects(
              publishAudio({ ...audioBase(parent), ...patch }),
              code("22023"),
            );
          const op = randomUUID(),
            config = audioBase(parent),
            result = await publishAudio(config, op, 0);
          policy = result.policyId;
          assert.deepEqual(await publishAudio(config, op, 0), result);
          await assert.rejects(
            publishAudio({ ...config, pricePerMinute: 0.02 }, op, 0),
            code("40001"),
          );
          await assert.rejects(
            publishAudio(config, randomUUID(), 0),
            code("40001"),
          );
          const terms = (
            await worker`select app.ai_audio_policy_terms(${authority}::uuid,${policy}::uuid,'local-test') value`
          )[0].value;
          assert.equal(terms.features, "transcription-duration");
          assert.equal(terms.pricePerMinute, "0.0045");
          assert.equal(terms.eurPerCurrencyUnit, "2");
          assert.equal(terms.reviewReference, undefined);
          await assert.rejects(reserve(ordinary), code("42501"));
          await assert.rejects(
            reserve(
              first,
              randomUUID(),
              "a".repeat(64),
              1000,
              policy,
              "local-test",
              randomUUID(),
            ),
            code("42501"),
          );
          for (const duration of [0, 99, 30001])
            await assert.rejects(
              reserve(first, randomUUID(), "a".repeat(64), duration),
              code("22023"),
            );
          await assert.rejects(
            reserve(first, randomUUID(), "invalid"),
            code("22023"),
          );
        },
      );
      const originalPolicy = policy;
      let originalOp = "";
      await t.test(
        "duration charge includes shared FX/extras; exact or cross-family retries never resend",
        async () => {
          originalOp = randomUUID();
          const before = total(await month()),
            r = await reserve(first, originalOp);
          assert.equal(r.sendAllowed, true);
          assert.equal(r.reservedNanoeur, "18000000");
          assert.equal(total(await month()) - before, BigInt(18000000));
          assert.equal((await reserve(first, originalOp)).sendAllowed, false);
          await assert.rejects(
            reserve(first, originalOp, "b".repeat(64)),
            code("40001"),
          );
          await assert.rejects(
            reserve(first, originalOp, "a".repeat(64), 2600),
            code("40001"),
          );
          await assert.rejects(reserve(second, originalOp), code("40001"));
          await assert.rejects(reserveText(first, originalOp), code("40001"));
          const textOp = randomUUID();
          assert.equal((await reserveText(first, textOp)).sendAllowed, true);
          await assert.rejects(reserve(first, textOp), code("40001"));
          const final = usage(),
            saved = await settle(originalOp, final);
          assert.equal(saved.state, "settled");
          assert.equal(saved.chargedNanoeur, "18000000");
          assert.deepEqual(await settle(originalOp, final), saved);
          await assert.rejects(
            settle(originalOp, { ...final, seconds: 3 }),
            code("40001"),
          );
          assert.equal((await reserve(first, originalOp)).sendAllowed, false);
          const other = randomUUID();
          await reserve(first, other);
          assert.equal((await settle(other, final)).reason, "usage-reused");
          const textRef = randomUUID();
          assert.equal(
            (await settleText(textOp, textUsage(textRef))).state,
            "settled",
          );
          const reuse = randomUUID();
          await reserve(first, reuse);
          assert.equal(
            (await settle(reuse, usage(2, textRef))).reason,
            "usage-reused",
          );
          const secondText = randomUUID();
          await reserveText(first, secondText);
          assert.equal(
            (await settleText(secondText, textUsage(final.requestId))).reason,
            "usage-reused",
          );
          const unknown = randomUUID();
          await reserve(first, unknown);
          const held = (await month()).reserved_nanoeur;
          for (const invalid of [
            null,
            {},
            { ...usage(), seconds: 0 },
            { ...usage(), features: "text-tokens" },
            { ...usage(), final: false },
          ])
            assert.equal((await settle(unknown, invalid)).state, "unknown");
          assert.equal((await month()).reserved_nanoeur, held);
          assert.equal((await settle(unknown, usage())).state, "settled");
        },
      );
      await t.test(
        "text/audio concurrent admissions and settlements share the same EUR5 ceiling",
        async () => {
          parent = await publish({
            ...base(),
            inputPerMillion: 250000,
            outputPerMillion: 250000,
          });
          policy = (
            await publishAudio({ ...audioBase(parent), pricePerMinute: 0.5 })
          ).policyId;
          const before = total(await month()),
            operations = Array.from({ length: 16 }, (_, index) => ({
              id: randomUUID(),
              audio: index % 2 === 0,
            }));
          const admitted = await Promise.all(
            operations.map(async (op) => ({
              ...op,
              value: await (op.audio
                ? reserve(first, op.id)
                : reserveText(second, op.id)),
            })),
          );
          const accepted = admitted.filter((x) => x.value.sendAllowed);
          assert.equal(
            accepted.length,
            Number((BigInt(5000000000) - before) / BigInt(2000000000)),
          );
          assert.ok(
            admitted
              .filter((x) => !x.value.sendAllowed)
              .every((x) => x.value.state === "exhausted"),
          );
          assert.equal(
            total(await month()),
            before + BigInt(accepted.length) * BigInt(2000000000),
          );
          await Promise.all(
            accepted.map((op) =>
              op.audio
                ? settle(op.id, usage())
                : settleText(op.id, textUsage()),
            ),
          );
          assert.ok(total(await month()) <= BigInt(5000000000));
          parent = await publish(base());
          policy = (await publishAudio(audioBase(parent))).policyId;
        },
      );
      await t.test(
        "rotation, disable and expiry fail closed without refunding historical holds",
        async () => {
          const old = policy,
            op = randomUUID();
          await reserve(first, op);
          const held = total(await month());
          await publishAudio({ enabled: false });
          assert.equal(
            (await reserve(first, randomUUID(), "a".repeat(64), 2500, old))
              .state,
            "unavailable",
          );
          assert.equal(
            (await reserve(first, op, "a".repeat(64), 2500, old)).sendAllowed,
            false,
          );
          assert.equal(total(await month()), held);
          policy = (await publishAudio(audioBase(parent))).policyId;
          parent = await publish(base());
          assert.equal((await reserve(first)).state, "unavailable");
          policy = (
            await publishAudio({
              ...audioBase(parent),
              validUntil: new Date(Date.now() + 1500).toISOString(),
            })
          ).policyId;
          await new Promise((resolve) => setTimeout(resolve, 1600));
          assert.equal((await reserve(first)).state, "unavailable");
          policy = (await publishAudio(audioBase(parent))).policyId;
          assert.equal(
            (
              await reserve(
                first,
                randomUUID(),
                "a".repeat(64),
                2500,
                policy,
                "wrong-environment",
              )
            ).state,
            "unavailable",
          );
        },
      );
      await t.test(
        "late settlement stays in its admission month and survives revoked premium",
        async () => {
          const historic = randomUUID();
          await admin`insert into app.ai_budget_months(period,reserved_nanoeur) values('2000-02-01',18000000)`;
          await admin`insert into app.ai_audio_reservations(operation_id,authority_id,policy_id,text_policy_id,environment,auth_user_id,profile_id,run_id,run_role,audio_digest,duration_millis,duration_limit_seconds,period,reserved_nanoeur)
        select ${historic}::uuid,authority_id,policy_id,text_policy_id,environment,auth_user_id,profile_id,run_id,run_role,audio_digest,duration_millis,duration_limit_seconds,'2000-02-01',reserved_nanoeur from app.ai_audio_reservations where operation_id=${originalOp}::uuid`;
          const current = await month();
          const r = await settle(historic, usage());
          assert.equal(r.state, "settled");
          assert.deepEqual(await month(), current);
          const [old] =
            await admin`select * from app.ai_budget_months where period='2000-02-01'`;
          assert.equal(old.spent_nanoeur, "18000000");
          assert.equal(old.reserved_nanoeur, "0");
          const op = randomUUID();
          await reserve(second, op);
          await admin`select app.set_premium_ai_access(${second.profile}::uuid,${second.run}::uuid,${second.auth}::uuid,${randomUUID()}::uuid,1,false,'Disposable revoke','MOV-340 fixture')`;
          await assert.rejects(reserve(second), code("42501"));
          assert.equal((await reserve(second, op)).sendAllowed, false);
          assert.equal((await settle(op, usage())).state, "settled");
          assert.equal(
            (
              await reserve(
                first,
                originalOp,
                "a".repeat(64),
                2500,
                originalPolicy,
              )
            ).sendAllowed,
            false,
          );
        },
      );
      await t.test(
        "immutable history cannot be deleted; overrun latches both channels off",
        async () => {
          for (const table of [
            "ai_audio_policies",
            "ai_audio_reservations",
            "ai_audio_settlements",
            "ai_audio_unknowns",
          ]) {
            await assert.rejects(
              admin.unsafe(`delete from app.${table}`),
              code("P0001"),
            );
            await assert.rejects(
              admin.unsafe(`truncate app.${table} cascade`),
              code("P0001"),
            );
          }
          const op = randomUUID();
          await reserve(first, op);
          assert.equal(
            (await settle(op, usage(61))).reason,
            "usage-exceeds-reservation",
          );
          assert.equal((await control()).suspended, true);
          assert.equal((await reserve(first)).state, "unavailable");
          assert.equal((await reserveText(first)).state, "unavailable");
          parent = await publish(base());
          policy = (await publishAudio(audioBase(parent))).policyId;
          assert.equal((await reserve(first)).state, "unavailable");
          assert.equal((await control()).suspended, true);
        },
      );
    } finally {
      await Promise.all([
        admin.end(),
        ...Object.values(clients).map((client) => client.end()),
      ]);
    }
  },
);
