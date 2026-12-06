import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const url = process.env.DATABASE_TEST_URL;
const allowed =
  !!url &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov347_[a-f0-9]{12}_(fresh|upgrade)$/.test(
    url,
  );
const code = (expected: string) => (e: unknown) =>
  e instanceof postgres.PostgresError && e.code === expected;
type Actor = { auth: string; profile: string; run: string };
type Policy = Record<string, string | number | boolean>;
test(
  "generated speech, transcription and text share one conservative global budget",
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
      assert.match(parsed.username, /^mov347_[a-z_]+_[a-f0-9]{12}$/);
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
    const speechControl = async () =>
      (await admin`select * from app.ai_speech_control`)[0];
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
    const speechBase = (parent: string): Policy => ({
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
      reviewReference: "MOV-347 disposable speech review",
    });
    const publishSpeech = async (
      config: Policy,
      operation: string = randomUUID(),
      revision?: number,
    ) =>
      (
        await admin`select app.set_ai_speech_policy(${operation}::uuid,${revision ?? (await speechControl()).revision},${admin.json(config)}::jsonb) value`
      )[0].value;
    const enroll = async (premium = true): Promise<Actor> => {
      const auth = randomUUID();
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov347-${auth}@example.test`},clock_timestamp(),false,false)`;
      const [r] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Audio budget fixture','Audio budget fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
      const actor = {
        auth,
        profile: r.identity_profile_id as string,
        run: r.identity_run_id as string,
      };
      if (premium)
        await admin`select app.set_premium_ai_access(${actor.profile}::uuid,${actor.run}::uuid,${auth}::uuid,${randomUUID()}::uuid,0,true,'Disposable speech budget fixture','MOV-340 fixture')`;
      return actor;
    };
    const authority = (await control()).authority_id as string;
    let parent = "",
      policy = "";
    const reserve = async (
      actor: Actor,
      op: string = randomUUID(),
      digest = "a".repeat(64),
      pid = policy,
      environment = "local-test",
      auth = authority,
    ) =>
      (
        await work(
          worker,
          actor,
          (tx) =>
            tx`select app.reserve_ai_speech_budget(${op}::uuid,${auth}::uuid,${pid}::uuid,${environment},${digest}) value`,
        )
      )[0].value;
    const reserveText = async (actor: Actor, op: string = randomUUID()) =>
      (
        await work(
          worker,
          actor,
          (tx) =>
            tx`select app.reserve_ai_budget(${op}::uuid,${authority}::uuid,${parent}::uuid,'local-test',100,100) value`,
        )
      )[0].value;
    const reserveAudio = async (actor: Actor, op: string = randomUUID()) =>
      (
        await work(
          worker,
          actor,
          (tx) =>
            tx`select app.reserve_ai_audio_budget(${op}::uuid,${authority}::uuid,${audioPolicy}::uuid,'local-test',${"b".repeat(64)},1000) value`,
        )
      )[0].value;
    const usage = (reference: string = randomUUID()) => ({
      final: true,
      provider: "openai",
      model: "gpt-realtime-2.1-mini",
      tier: "standard",
      currency: "USD",
      features: "speech-tokens",
      requestId: reference,
      inputTokens: 100,
      textTokens: 20,
      audioTokens: 100,
    });
    const settle = async (op: string, value: unknown) =>
      (
        await worker`select app.settle_ai_speech_budget(${op}::uuid,${authority}::uuid,${worker.json(value as postgres.JSONValue)}::jsonb) value`
      )[0].value;
    const month = async () =>
      (
        await admin`select * from app.ai_budget_months where period=app.ai_budget_period(clock_timestamp())`
      )[0];
    const total = (m: postgres.Row) =>
      BigInt(m.spent_nanoeur) +
      BigInt(m.reserved_nanoeur) +
      BigInt(m.overhead_nanoeur);
    let audioPolicy = "";
    try {
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) select ${"speech-budget-" + randomUUID()},'Disposable speech catalogue','active','public',current_date,clock_timestamp(),clock_timestamp()+interval '365 days' where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
      const first = await enroll(),
        second = await enroll(),
        ordinary = await enroll(false);
      parent = await publish(base());
      const audioConfig = {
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
        reviewReference: "MOV-347 disposable audio",
      };
      audioPolicy = (
        await admin`select app.set_ai_audio_policy(${randomUUID()}::uuid,(select revision from app.ai_audio_control),${admin.json(audioConfig)}::jsonb) value`
      )[0].value.policyId;
      if (process.env.AI_SPEECH_TEST_PHASE === "prior") {
        const op = randomUUID(),
          audioOp = randomUUID();
        assert.equal((await reserveText(first, op)).sendAllowed, true);
        assert.equal((await reserveAudio(first, audioOp)).sendAllowed, true);
        await worker`select app.settle_ai_audio_budget(${audioOp}::uuid,${authority}::uuid,${worker.json({ final: true, provider: "openai", model: "gpt-transcribe", tier: "standard", currency: "USD", features: "transcription-duration", requestId: randomUUID(), seconds: 1 })}::jsonb)`;
        return;
      }
      await t.test(
        "disabled installation, strict policies and worker authority",
        async () => {
          assert.equal((await speechControl()).policy_id, null);
          for (const client of Object.values(clients)) {
            await assert.rejects(
              client`select * from app.ai_speech_reservations`,
              code("42501"),
            );
            await assert.rejects(
              client`select app.set_ai_speech_policy(${randomUUID()}::uuid,0,'{"enabled":false}'::jsonb)`,
              code("42501"),
            );
          }
          for (const [role, client] of Object.entries(clients))
            if (role !== "app_ai_budget_worker") {
              await assert.rejects(
                client`select app.ai_speech_policy_terms(${authority}::uuid,${randomUUID()}::uuid,'local-test')`,
                code("42501"),
              );
              await assert.rejects(
                work(
                  client,
                  first,
                  (tx) =>
                    tx`select app.reserve_ai_speech_budget(${randomUUID()}::uuid,${authority}::uuid,${randomUUID()}::uuid,'local-test',${"a".repeat(64)})`,
                ),
                code("42501"),
              );
            }
          for (const patch of [
            { model: "gpt-4o-mini-tts" },
            { features: "transcription-duration" },
            { inputPerMillion: 0 },
            { audioOutputPerMillion: 0.1 },
            { textOutputPerMillion: -1 },
            { currency: "EUR" },
            { textPolicyId: randomUUID() },
            { validUntil: "2000-01-01T00:00:00Z" },
            { extra: 1 },
          ] as Policy[])
            await assert.rejects(
              publishSpeech({ ...speechBase(parent), ...patch }),
              code("22023"),
            );
          const config = speechBase(parent),
            op = randomUUID(),
            result = await publishSpeech(config, op, 0);
          policy = result.policyId;
          assert.deepEqual(await publishSpeech(config, op, 0), result);
          await assert.rejects(
            publishSpeech({ ...config, inputPerMillion: 1 }, op, 0),
            code("40001"),
          );
          await assert.rejects(
            publishSpeech(config, randomUUID(), 0),
            code("40001"),
          );
          const terms = (
            await worker`select app.ai_speech_policy_terms(${authority}::uuid,${policy}::uuid,'local-test') value`
          )[0].value;
          assert.equal(terms.inputPerMillion, "0.6");
          assert.equal(terms.audioOutputPerMillion, "20");
          assert.equal(terms.reviewReference, undefined);
          await assert.rejects(reserve(ordinary), code("42501"));
          await assert.rejects(
            reserve(first, randomUUID(), "invalid"),
            code("22023"),
          );
          await assert.rejects(
            reserve(
              first,
              randomUUID(),
              "a".repeat(64),
              policy,
              "local-test",
              randomUUID(),
            ),
            code("42501"),
          );
          assert.equal(
            (
              await reserve(
                first,
                randomUUID(),
                "a".repeat(64),
                policy,
                "other-environment",
              )
            ).state,
            "unavailable",
          );
        },
      );
      await t.test(
        "conservative hold, exact settlement/recovery and all-family replay",
        async () => {
          const op = randomUUID(),
            before = total(await month()),
            r = await reserve(first, op);
          assert.equal(r.sendAllowed, true);
          assert.equal(r.reservedNanoeur, "183500800");
          assert.equal(total(await month()) - before, BigInt(183500800));
          assert.equal((await reserve(first, op)).sendAllowed, false);
          await assert.rejects(
            reserve(first, op, "b".repeat(64)),
            code("40001"),
          );
          await assert.rejects(reserve(second, op), code("40001"));
          await assert.rejects(reserveText(first, op), code("40001"));
          await assert.rejects(reserveAudio(first, op), code("40001"));
          for (const reserveOther of [reserveText, reserveAudio]) {
            const other = randomUUID();
            await reserveOther(first, other);
            await assert.rejects(reserve(first, other), code("40001"));
          }
          const final = usage(),
            saved = await settle(op, final);
          assert.equal(saved.state, "settled");
          assert.equal(saved.chargedNanoeur, "8432000");
          assert.deepEqual(await settle(op, final), saved);
          await assert.rejects(
            settle(op, { ...final, audioTokens: 101 }),
            code("40001"),
          );
          const duplicate = randomUUID();
          await reserve(first, duplicate);
          assert.equal((await settle(duplicate, final)).state, "unknown");
          const text = randomUUID();
          await reserveText(first, text);
          const textFinal = {
            final: true,
            provider: "openai",
            model: "fixture-text",
            tier: "standard",
            currency: "USD",
            requestId: final.requestId,
            inputTokens: 1,
            outputTokens: 1,
          };
          // Fixture text policy uses provider=fixture: cross-family identity uses provider plus reference.
          assert.equal(
            (
              await worker`select app.settle_ai_budget(${text}::uuid,${authority}::uuid,${worker.json(textFinal)}::jsonb) value`
            )[0].value.state,
            "unknown",
          );
          const audio = randomUUID();
          await reserveAudio(first, audio);
          assert.equal(
            (
              await worker`select app.settle_ai_audio_budget(${audio}::uuid,${authority}::uuid,${worker.json({ final: true, provider: "openai", model: "gpt-transcribe", tier: "standard", currency: "USD", features: "transcription-duration", requestId: final.requestId, seconds: 1 })}::jsonb) value`
            )[0].value.state,
            "unknown",
          );
        },
      );
      await t.test(
        "unknown usage keeps holds; pinned settlement survives revocation and rotation",
        async () => {
          const op = randomUUID();
          await reserve(first, op);
          const held = total(await month());
          for (const bad of [
            null,
            { ...usage(), inputTokens: -1 },
            { ...usage(), audioTokens: 0.5 },
            { ...usage(), requestId: "bad ref" },
            { ...usage(), extra: 1 },
          ])
            assert.equal((await settle(op, bad)).state, "unknown");
          assert.equal(total(await month()), held);
          const oldPolicy = policy,
            oldParent = parent;
          await admin`select app.set_premium_ai_access(${first.profile}::uuid,${first.run}::uuid,${first.auth}::uuid,${randomUUID()}::uuid,1,false,'Fixture revocation','MOV-347')`;
          parent = await publish({ ...base(), eurPerCurrencyUnit: 3 });
          assert.equal(
            (await reserve(second, randomUUID(), "a".repeat(64), oldPolicy))
              .state,
            "unavailable",
          );
          assert.equal((await settle(op, usage())).chargedNanoeur, "8432000");
          parent = oldParent; // only for existing text adapter; restore by publishing new policy for future admission.
          parent = await publish(base());
          policy = (await publishSpeech(speechBase(parent))).policyId;
          audioPolicy = (
            await admin`select app.set_ai_audio_policy(${randomUUID()}::uuid,(select revision from app.ai_audio_control),${admin.json({ ...audioConfig, textPolicyId: parent })}::jsonb) value`
          )[0].value.policyId;
        },
      );
      await t.test(
        "text, transcription and speech race for one final allowance",
        async () => {
          // Immutable old history remains; raise only the owner-approved monthly overhead to bound remaining space.
          const m = await month(),
            headroom = BigInt(200000000),
            overhead =
              BigInt(5000000000) -
              BigInt(m.spent_nanoeur) -
              BigInt(m.reserved_nanoeur) -
              headroom;
          parent = await publish({
            ...base(),
            monthlyOverheadNanoeur: Number(overhead),
          });
          policy = (await publishSpeech(speechBase(parent))).policyId;
          audioPolicy = (
            await admin`select app.set_ai_audio_policy(${randomUUID()}::uuid,(select revision from app.ai_audio_control),${admin.json({ ...audioConfig, textPolicyId: parent })}::jsonb) value`
          )[0].value.policyId;
          const outcomes = await Promise.all(
            Array.from({ length: 30 }, (_, i) =>
              i % 3 === 0
                ? reserve(second)
                : i % 3 === 1
                  ? reserveAudio(second)
                  : reserveText(second),
            ),
          );
          assert.ok(outcomes.some((r) => r.sendAllowed === true));
          assert.ok(outcomes.some((r) => r.state === "exhausted"));
          assert.ok(total(await month()) <= BigInt(5000000000));
          await assert.rejects(
            admin`update app.ai_speech_reservations set text_digest=${"c".repeat(64)}`,
            code("P0001"),
          );
        },
      );
      await t.test(
        "over-bound final usage suspends all paid admission and retains hold",
        async () => {
          const [row] =
            await admin`select operation_id from app.ai_speech_reservations r where not exists(select 1 from app.ai_speech_settlements s where s.operation_id=r.operation_id) limit 1`;
          const before = total(await month());
          assert.equal(
            (await settle(row.operation_id, { ...usage(), audioTokens: 2049 }))
              .state,
            "unknown",
          );
          assert.equal((await control()).suspended, true);
          assert.equal(total(await month()), before);
          assert.equal((await reserve(second)).state, "unavailable");
          assert.equal((await reserveText(second)).state, "unavailable");
          assert.equal((await reserveAudio(second)).state, "unavailable");
        },
      );
    } finally {
      await Promise.all([
        admin.end(),
        ...Object.values(clients).map((c) => c.end()),
      ]);
    }
  },
);
