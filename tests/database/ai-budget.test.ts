import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const url = process.env.DATABASE_TEST_URL;
const allowed =
  !!url &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov316_[a-f0-9]{12}_(fresh|upgrade)$/.test(
    url,
  );
const code = (expected: string) => (error: unknown) =>
  error instanceof postgres.PostgresError && error.code === expected;
type Actor = { auth: string; profile: string; run: string };
type Policy = Record<string, string | number | boolean>;

test(
  "single AI budget authority, conservative admission and charge recovery",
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
      assert.match(parsed.username, /^mov316_[a-z_]+_[a-f0-9]{12}$/);
    }
    const connect = (value: string) =>
      postgres(value, {
        max: 12,
        prepare: false,
        onnotice() {},
        connection: { statement_timeout: 10000 },
      });
    const admin = connect(url!);
    const clients = Object.fromEntries(
      Object.entries(urls).map(([role, value]) => [role, connect(value)]),
    );
    const worker = clients.app_ai_budget_worker,
      runtime = clients.app_runtime;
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
    let authority: string;
    const base = (): Policy => ({
      enabled: true,
      environment: "local-test",
      provider: "fixture",
      model: "fixture-text-v1",
      tier: "standard",
      currency: "USD",
      features: "text-tokens",
      inputPerMillion: 0.1,
      outputPerMillion: 0.5,
      eurPerCurrencyUnit: 1,
      extrasMultiplierPpm: 1250000,
      fixedNanoeur: 11,
      monthlyOverheadNanoeur: 1000,
      validUntil: new Date(
        Date.now() +
          (process.env.AI_BUDGET_TEST_VALIDITY_DAYS === "30"
            ? 30 * 24 * 3600000 - 60000
            : 3600000),
      ).toISOString(),
      reviewReference: "fixture-review-only",
      fxReference: "fixture-fx-upper-bound",
      extrasReference: "fixture-all-extras-included",
      fundingReference: "fixture-no-funding-operation",
      topologyReference: "fixture-single-environment",
    });
    const publish = async (
      config: Policy,
      operation: string = randomUUID(),
      revision?: number,
    ) =>
      (
        await admin`select app.set_ai_budget_policy(${operation}::uuid,${revision ?? (await control()).revision},${admin.json(config)}::jsonb) result`
      )[0].result as { policyId: string; revision: number };
    const enroll = async (premium = true): Promise<Actor> => {
      const auth = randomUUID();
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov316-${auth}@example.test`},statement_timestamp(),false,false)`;
      const [r] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Budget fixture','Budget fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
      const actor = {
        auth,
        profile: r.identity_profile_id as string,
        run: r.identity_run_id as string,
      };
      if (premium)
        await admin`select app.set_premium_ai_access(${actor.profile}::uuid,${actor.run}::uuid,${auth}::uuid,${randomUUID()}::uuid,0,true,'Isolated budget test access','fixture-operator')`;
      return actor;
    };
    const reserve = async (
      actor: Actor,
      policy: string,
      operation: string = randomUUID(),
      input = 100,
      output = 20,
      environment = "local-test",
      authorityId?: string,
    ) =>
      (
        await work(
          worker,
          actor,
          (tx) =>
            tx`select app.reserve_ai_budget(${operation}::uuid,${authorityId ?? authority}::uuid,${policy}::uuid,${environment},${input},${output}) result`,
        )
      )[0].result as {
        operationId: string;
        sendAllowed: boolean;
        reservedNanoeur?: string;
        state?: string;
      };
    const usage = (
      inputTokens = 10,
      outputTokens = 4,
      requestId: string = randomUUID(),
    ) => ({
      final: true,
      provider: "fixture",
      model: "fixture-text-v1",
      tier: "standard",
      currency: "USD",
      requestId,
      inputTokens,
      outputTokens,
    });
    const settle = async (
      operation: string,
      value: unknown,
      authorityId?: string,
    ) =>
      (
        await worker`select app.settle_ai_budget(${operation}::uuid,${authorityId ?? authority}::uuid,${worker.json(value as postgres.JSONValue)}::jsonb) result`
      )[0].result as {
        state: string;
        reason?: string;
        chargedNanoeur?: string;
      };
    const months = () =>
      admin`select period::text period,spent_nanoeur,reserved_nanoeur,overhead_nanoeur from app.ai_budget_months order by period`;
    const status = async (actor: Actor) =>
      (
        await work(
          runtime,
          actor,
          (tx) => tx`select app.current_ai_budget_status() result`,
        )
      )[0].result;
    try {
      authority = (await control()).authority_id;
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at)
      select ${"budget-" + randomUUID()},'Budget isolated catalogue','active','public',current_date,statement_timestamp(),statement_timestamp()+interval '365 days'
      where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
      const first = await enroll(),
        second = await enroll(),
        ordinary = await enroll(false);
      await t.test(
        "installation is closed, status is minimal and forged actor/premium context cannot admit",
        async () => {
          assert.equal((await control()).policy_id, null);
          assert.equal((await control()).suspended, false);
          assert.equal((await months()).length, 0);
          assert.equal((await status(first)).state, "unavailable");
          assert.deepEqual(await status(ordinary), {
            state: "premium-required",
          });
          await assert.rejects(
            runtime`select app.current_ai_budget_status()`,
            code("42501"),
          );
          await assert.rejects(
            reserve({ ...first, auth: second.auth }, randomUUID()),
            code("42501"),
          );
          await assert.rejects(reserve(ordinary, randomUUID()), code("42501"));
          assert.equal((await reserve(first, randomUUID())).sendAllowed, false);
        },
      );
      await t.test(
        "ordinary roles and the dedicated worker cannot read private data, configure, reset or bypass authority",
        async () => {
          const queries = [
            "select * from app.ai_budget_control",
            "select * from app.ai_budget_policies",
            "select * from app.ai_budget_months",
            "select * from app.ai_budget_reservations",
            "select * from app.ai_budget_settlements",
            "select * from app.ai_budget_unknowns",
            "update app.ai_budget_months set spent_nanoeur=0",
            "truncate app.ai_budget_reservations",
            "select app.set_ai_budget_policy(null,0,'{}'::jsonb)",
            "select app.ai_budget_cost('{}'::jsonb,1,1)",
            "select app.validate_ai_budget_policy('{}'::jsonb)",
          ];
          for (const [role, client] of Object.entries(clients)) {
            for (const query of queries)
              await assert.rejects(
                client.unsafe(query),
                code("42501"),
                `${role}: ${query}`,
              );
            if (role !== "app_ai_budget_worker") {
              await assert.rejects(
                client`select app.reserve_ai_budget(null,null,null,null,1,1)`,
                code("42501"),
              );
              await assert.rejects(
                client`select app.settle_ai_budget(null,null,null)`,
                code("42501"),
              );
            }
            if (role !== "app_runtime")
              await assert.rejects(
                client`select app.current_ai_budget_status()`,
                code("42501"),
              );
          }
          const [row] =
            await admin`select bool_and(c.relrowsecurity and c.relforcerowsecurity and pg_get_userbyid(c.relowner)='app_owner') protected from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='app' and c.relkind='r' and c.relname like 'ai_budget_%'`;
          assert.equal(row.protected, true);
        },
      );
      await t.test(
        "owner policy needs a complete bounded cost/FX/extras/funding/topology basis",
        async () => {
          const missing = base();
          delete missing.fxReference;
          for (const invalid of [
            missing,
            { ...base(), features: "web-search" },
            { ...base(), currency: "GBP" },
            { ...base(), eurPerCurrencyUnit: 0 },
            { ...base(), extrasMultiplierPpm: 999999 },
            { ...base(), fixedNanoeur: -1 },
            { ...base(), monthlyOverheadNanoeur: 5000000001 },
            { ...base(), inputPerMillion: 0.000000001 },
            { ...base(), validUntil: "tomorrow" },
            {
              ...base(),
              validUntil: new Date(
                Date.now() +
                  (process.env.AI_BUDGET_TEST_VALIDITY_DAYS === "30"
                    ? 31 * 24 * 3600000
                    : 25 * 3600000),
              ).toISOString(),
            },
            {
              ...base(),
              validUntil: new Date(Date.now() - 1000).toISOString(),
            },
            { ...base(), currency: "EUR", eurPerCurrencyUnit: 0.9 },
            { ...base(), enabled: false },
            { ...base(), fundingReference: "" },
          ]) {
            await assert.rejects(publish(invalid), code("22023"));
          }
          assert.equal((await control()).revision, 0);
        },
      );
      let policy: string,
        initialPolicy: string,
        pending: string,
        pendingUsage: ReturnType<typeof usage>;
      await t.test(
        "global reservations include exact conversion/extras/fixed charge, ceiling rounding and overhead",
        async () => {
          const config = base(),
            op = randomUUID();
          const result = await publish(config, op);
          policy = initialPolicy = result.policyId;
          assert.deepEqual(await publish(config, op, 0), result);
          await assert.rejects(
            publish({ ...config, inputPerMillion: 0.2 }, op, 0),
            code("40001"),
          );
          await assert.rejects(publish(base(), randomUUID(), 0), code("40001"));
          await assert.rejects(
            reserve(
              first,
              policy,
              randomUUID(),
              100,
              20,
              "local-test",
              randomUUID(),
            ),
            code("42501"),
          );
          assert.equal(
            (await reserve(first, policy, randomUUID(), 100, 20, "uat")).state,
            "unavailable",
          );
          const held = await reserve(first, policy);
          pending = held.operationId;
          assert.equal(held.sendAllowed, true);
          assert.equal(held.reservedNanoeur, "25011");
          const [month] = await months();
          assert.equal(month.reserved_nanoeur, "25011");
          assert.equal(month.overhead_nanoeur, "1000");
          assert.equal(month.spent_nanoeur, "0");
          const resultStatus = await status(second);
          assert.equal(resultStatus.state, "ready");
          assert.deepEqual(Object.keys(resultStatus).sort(), [
            "resetsAt",
            "state",
          ]);
          const tiny = await reserve(second, policy, randomUUID(), 0, 1);
          // 0.5 per million * 1.25 = 625 nano-EUR, plus the fixed11.
          assert.equal(tiny.reservedNanoeur, "636");
          await settle(tiny.operationId, usage(0, 1));
          const fractional = (
            await publish({
              ...base(),
              inputPerMillion: 0.00000001,
              outputPerMillion: 0.00000001,
              fixedNanoeur: 0,
            })
          ).policyId;
          const rounded = await reserve(second, fractional, randomUUID(), 0, 1);
          assert.equal(rounded.reservedNanoeur, "1");
          await settle(rounded.operationId, usage(0, 1));
          policy = (await publish(base())).policyId;
        },
      );
      await t.test(
        "concurrent exact retry authorizes sending once; changed/cross-actor retry cannot mint credit",
        async () => {
          const id = randomUUID(),
            before = (await months())[0].reserved_nanoeur;
          const results = await Promise.all([
            reserve(first, policy, id),
            reserve(first, policy, id),
          ]);
          assert.equal(results.filter((r) => r.sendAllowed).length, 1);
          assert.equal(
            BigInt((await months())[0].reserved_nanoeur) - BigInt(before),
            BigInt(25011),
          );
          for (const retry of [
            () => reserve(first, policy, id, 101),
            () => reserve(second, policy, id),
            () => reserve(first, policy, id, 100, 20, "uat"),
            () => reserve(first, randomUUID(), id),
          ])
            await assert.rejects(retry(), code("40001"));
          await settle(id, usage());
          assert.equal((await reserve(first, policy, id)).sendAllowed, false);
        },
      );
      await t.test(
        "final usage settles exactly once at pinned old rates even after policy rotation",
        async () => {
          policy = (
            await publish({
              ...base(),
              inputPerMillion: 9,
              outputPerMillion: 10,
              eurPerCurrencyUnit: 0.8,
              extrasMultiplierPpm: 1500000,
            })
          ).policyId;
          assert.equal(
            (await reserve(second, initialPolicy)).state,
            "unavailable",
          );
          const converted = await reserve(second, policy);
          assert.equal(converted.reservedNanoeur, "1320011");
          assert.equal(
            (await settle(converted.operationId, usage(1, 1))).chargedNanoeur,
            "22811",
          );
          const before = (await months())[0];
          pendingUsage = usage();
          const results = await Promise.all([
            settle(pending, pendingUsage),
            settle(pending, pendingUsage),
          ]);
          assert.deepEqual(results[0], results[1]);
          assert.equal(results[0].chargedNanoeur, "3761");
          const after = (await months())[0];
          assert.equal(
            BigInt(after.spent_nanoeur) - BigInt(before.spent_nanoeur),
            BigInt(3761),
          );
          assert.equal(
            BigInt(before.reserved_nanoeur) - BigInt(after.reserved_nanoeur),
            BigInt(25011),
          );
          await assert.rejects(
            settle(pending, { ...pendingUsage, outputTokens: 3 }),
            code("40001"),
          );
          assert.equal(
            (
              await admin`select count(*) n from app.ai_budget_settlements where operation_id=${pending}::uuid`
            )[0].n,
            "1",
          );
          policy = (await publish(base())).policyId;
        },
      );
      await t.test(
        "missing, malformed and reused evidence keeps worst-case holds until verified reconciliation",
        async () => {
          const held = await reserve(first, policy),
            before = (await months())[0];
          for (const invalid of [
            null,
            [],
            "not usage",
            {},
            { ...usage(), final: false },
            { ...usage(), inputTokens: -1 },
            { ...usage(), outputTokens: 1.2 },
            { ...usage(), model: "other" },
            { ...usage(), extraCharge: 1 },
            { ...usage(), requestId: "unsafe\nreference" },
          ])
            assert.equal(
              (await settle(held.operationId, invalid)).state,
              "unknown",
            );
          assert.deepEqual((await months())[0], before);
          assert.equal(
            (await settle(held.operationId, pendingUsage)).reason,
            "usage-reused",
          );
          assert.deepEqual((await months())[0], before);
          assert.equal(
            (await reserve(first, policy, held.operationId)).sendAllowed,
            false,
          );
          assert.equal(
            (await settle(held.operationId, usage())).state,
            "settled",
          );
        },
      );
      await t.test(
        "disable, owner-command replay, expiry and revoked premium fence new requests but preserve past charges",
        async () => {
          const held = await reserve(first, policy);
          await publish({ enabled: false });
          assert.equal((await reserve(first, policy)).sendAllowed, false);
          const current = await control();
          const original = (
            await admin`select config from app.ai_budget_policies where operation_id=${initialPolicy}::uuid`
          )[0].config;
          await publish(original, initialPolicy, 0);
          assert.equal((await control()).policy_id, current.policy_id);
          await admin`select app.set_premium_ai_access(${first.profile}::uuid,${first.run}::uuid,${first.auth}::uuid,${randomUUID()}::uuid,1,false,'Revoke isolated budget access','fixture-operator')`;
          assert.equal(
            (await reserve(first, policy, held.operationId)).sendAllowed,
            false,
          );
          await assert.rejects(reserve(first, policy), code("42501"));
          assert.equal(
            (await settle(held.operationId, usage())).state,
            "settled",
          );
          await admin`select app.set_premium_ai_access(${first.profile}::uuid,${first.run}::uuid,${first.auth}::uuid,${randomUUID()}::uuid,2,true,'Restore isolated budget access','fixture-operator')`;
          const deadline = Date.now() + 1500;
          const expires = (
            await publish({
              ...base(),
              validUntil: new Date(deadline).toISOString(),
            })
          ).policyId;
          await new Promise((resolve) =>
            setTimeout(resolve, Math.max(0, deadline - Date.now() + 20)),
          );
          assert.equal((await reserve(first, expires)).state, "unavailable");
          assert.equal((await status(first)).state, "unavailable");
          policy = (await publish(base())).policyId;
        },
      );
      await t.test(
        "membership deletion cannot erase or prevent reconciliation of a charged attempt",
        async () => {
          const actor = await enroll();
          const held = await reserve(actor, policy);
          await admin`delete from app.demo_run_participants where profile_id=${actor.profile}::uuid and run_id=${actor.run}::uuid`;
          await assert.rejects(status(actor), code("42501"));
          assert.equal(
            (await settle(held.operationId, usage())).state,
            "settled",
          );
          assert.equal(
            (
              await admin`select count(*) n from app.ai_budget_reservations where operation_id=${held.operationId}::uuid`
            )[0].n,
            "1",
          );
        },
      );
      await t.test(
        "concurrent accounts share one EUR5 pool; token ceilings and overhead cannot overbook",
        async () => {
          policy = (
            await publish({
              ...base(),
              inputPerMillion: 1000,
              outputPerMillion: 1000,
              extrasMultiplierPpm: 1000000,
              fixedNanoeur: 0,
              monthlyOverheadNanoeur: 2000,
            })
          ).policyId;
          assert.equal(
            (await months())[0].overhead_nanoeur,
            "2000",
            "monthly overhead is held before the first request",
          );
          const results = await Promise.all(
            Array.from({ length: 12 }, (_, i) =>
              reserve(i % 2 ? first : second, policy, randomUUID(), 1000, 1000),
            ),
          );
          const admitted = results.filter((r) => r.sendAllowed);
          assert.equal(admitted.length, 2);
          assert.ok(
            results
              .filter((r) => !r.sendAllowed)
              .every((r) => r.state === "exhausted"),
          );
          const month = (await months())[0];
          assert.equal(month.reserved_nanoeur, "4000000000");
          assert.ok(
            BigInt(month.spent_nanoeur) +
              BigInt(month.reserved_nanoeur) +
              BigInt(month.overhead_nanoeur) <=
              BigInt(5000000000),
          );
          const beforePolicy = await control();
          await assert.rejects(
            publish({ ...base(), monthlyOverheadNanoeur: 2000000000 }),
            code("22023"),
          );
          assert.deepEqual(await control(), beforePolicy);
          assert.deepEqual((await months())[0], month);
          const [, competing] = await Promise.all([
            settle(admitted[0].operationId, usage(1, 0)),
            reserve(second, policy, randomUUID(), 1000, 1000),
          ]);
          const duringRace = (await months())[0];
          assert.ok(
            BigInt(duringRace.spent_nanoeur) +
              BigInt(duringRace.reserved_nanoeur) +
              BigInt(duringRace.overhead_nanoeur) <=
              BigInt(5000000000),
          );
          if (competing.sendAllowed)
            await settle(competing.operationId, usage(1, 0));
          else assert.equal(competing.state, "exhausted");
          await settle(admitted[1].operationId, usage(1, 0));
          policy = (await publish({ ...base(), monthlyOverheadNanoeur: 0 }))
            .policyId;
          const small = await reserve(first, policy);
          assert.equal((await months())[0].overhead_nanoeur, "2000");
          await settle(small.operationId, usage());
          const absurd = (
            await publish({
              ...base(),
              inputPerMillion: 1000000,
              outputPerMillion: 1000000,
              eurPerCurrencyUnit: 1000,
              extrasMultiplierPpm: 10000000,
            })
          ).policyId;
          assert.equal(
            (await reserve(first, absurd, randomUUID(), 1000000, 1000000))
              .state,
            "exhausted",
          );
          policy = (await publish(base())).policyId;
        },
      );
      await t.test(
        "Berlin boundaries and original admission-month settlement cannot reset or free another period",
        async () => {
          for (const [instant, expected] of [
            ["2026-11-30T22:59:59Z", "2026-11-01"],
            ["2026-11-30T23:00:00Z", "2026-12-01"],
            ["2026-06-30T22:00:00Z", "2026-07-01"],
            ["2026-12-31T23:00:00Z", "2027-01-01"],
          ])
            assert.equal(
              (
                await admin`select app.ai_budget_period(${instant}::timestamptz)::text value`
              )[0].value,
              expected,
            );
          const current = await work(worker, first, async (tx) => {
            await tx`select set_config('app.ai_budget_clock','2000-01-01',true)`;
            return tx`select app.reserve_ai_budget(${randomUUID()}::uuid,${authority}::uuid,${policy}::uuid,'local-test',100,20) result`;
          });
          const source = current[0].result.operationId as string,
            historical = randomUUID();
          const [real] =
            await admin`select period::text period from app.ai_budget_reservations where operation_id=${source}::uuid`;
          assert.notEqual(real.period, "2000-01-01");
          // Historical data fixture is confined to this owned scratch DB; no test clock API exists.
          await admin`insert into app.ai_budget_months(period,reserved_nanoeur) values('2000-01-01',25011)`;
          await admin`insert into app.ai_budget_reservations(operation_id,authority_id,policy_id,environment,auth_user_id,profile_id,run_id,period,input_limit,output_limit,reserved_nanoeur)
        select ${historical},authority_id,policy_id,environment,auth_user_id,profile_id,run_id,'2000-01-01',input_limit,output_limit,reserved_nanoeur from app.ai_budget_reservations where operation_id=${source}::uuid`;
          const before = (await months()).find(
            (m) => m.period !== "2000-01-01",
          );
          await settle(historical, usage());
          assert.deepEqual(
            (await months()).find((m) => m.period !== "2000-01-01"),
            before,
          );
          const [old] =
            await admin`select * from app.ai_budget_months where period='2000-01-01'`;
          assert.equal(old.spent_nanoeur, "3761");
          assert.equal(old.reserved_nanoeur, "0");
          // Simulate a committed admission response lost before dispatch: the new-month hold persists.
          assert.equal(
            (await reserve(first, policy, source)).sendAllowed,
            false,
          );
          assert.equal((await settle(source, null)).state, "unknown");
        },
      );
      await t.test(
        "immutable accounting evidence and rollback prevent credit fabrication",
        async () => {
          for (const table of [
            "ai_budget_policies",
            "ai_budget_reservations",
            "ai_budget_settlements",
            "ai_budget_unknowns",
          ]) {
            for (const query of [
              `delete from app.${table}`,
              `truncate app.${table} cascade`,
              `update app.${table} set created_at=clock_timestamp()`,
            ])
              await assert.rejects(admin.unsafe(query), /immutable/);
          }
          const before = await months(),
            operation = randomUUID();
          await assert.rejects(
            work(worker, first, async (tx) => {
              await tx`select app.reserve_ai_budget(${operation}::uuid,${authority}::uuid,${policy}::uuid,'local-test',100,20)`;
              throw Error("rollback admission fixture");
            }),
            /rollback admission fixture/,
          );
          assert.deepEqual(await months(), before);
          assert.equal(
            (
              await admin`select count(*) n from app.ai_budget_reservations where operation_id=${operation}::uuid`
            )[0].n,
            "0",
          );
        },
      );
      await t.test(
        "reported usage overrun retains the full hold and latches all future paid admission off",
        async () => {
          const held = await reserve(first, policy),
            before = await months();
          await assert.rejects(
            settle(held.operationId, usage(), randomUUID()),
            code("42501"),
          );
          assert.equal(
            (await settle(held.operationId, usage(101, 4))).reason,
            "usage-exceeds-reservation",
          );
          assert.deepEqual(await months(), before);
          assert.equal((await control()).suspended, true);
          policy = (await publish(base())).policyId;
          assert.equal((await reserve(second, policy)).state, "unavailable");
          assert.equal((await status(second)).state, "unavailable");
          assert.equal(
            (await settle(held.operationId, usage())).state,
            "settled",
          );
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
