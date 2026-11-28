import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
const url = process.env.DATABASE_TEST_URL;
test(
  "restricted active policy proof and rotation fencing",
  {
    skip:
      !url ||
      !/^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov319_[a-f0-9]{12}_(fresh|upgrade)$/.test(
        url,
      ),
  },
  async () => {
    const urls = JSON.parse(process.env.AI_BUDGET_TEST_URLS!) as Record<
      string,
      string
    >;
    for (const value of Object.values(urls)) {
      const u = new URL(value);
      assert.equal(u.hostname, "127.0.0.1");
      assert.equal(u.port, "55322");
      assert.equal(u.pathname, new URL(url!).pathname);
      assert.match(u.username, /^mov319_[a-z_]+_[a-f0-9]{12}$/);
    }
    const admin = postgres(url!, { prepare: false, onnotice() {} }),
      worker = postgres(urls.app_ai_budget_worker, {
        prepare: false,
        onnotice() {},
      });
    const deny = (e: unknown) =>
      e instanceof postgres.PostgresError && e.code === "42501";
    try {
      const [c] = await admin`select * from app.ai_budget_control`;
      const policy = randomUUID();
      const read = (p = policy, environment = "fixture") =>
        worker`select app.ai_budget_policy_terms(${c.authority_id}::uuid,${p}::uuid,${environment}) result`;
      assert.equal((await read())[0].result, null);
      await assert.rejects(
        worker`select app.ai_budget_policy_terms(${randomUUID()}::uuid,${policy}::uuid,'fixture')`,
        deny,
      );
      const config = {
        enabled: true,
        environment: "fixture",
        provider: "fixture",
        model: "fixture-text-v1",
        tier: "standard",
        currency: "USD",
        features: "text-tokens",
        inputPerMillion: 1,
        outputPerMillion: 1,
        eurPerCurrencyUnit: 1,
        extrasMultiplierPpm: 1200000,
        fixedNanoeur: 0,
        monthlyOverheadNanoeur: 0,
        validUntil: new Date(Date.now() + 3600000).toISOString(),
        reviewReference: "private-review-reference",
        fxReference: "private-fx-reference",
        extrasReference: "private-extras-reference",
        fundingReference: "private-funding-reference",
        topologyReference: "private-topology-reference",
      };
      await admin`select app.set_ai_budget_policy(${policy}::uuid,0,${admin.json(config)}::jsonb)`;
      const terms = (await read())[0].result;
      assert.deepEqual(
        Object.keys(terms).sort(),
        [
          "provider",
          "model",
          "tier",
          "currency",
          "features",
          "inputPerMillion",
          "outputPerMillion",
          "eurPerCurrencyUnit",
          "extrasMultiplierPpm",
          "fixedNanoeur",
          "validUntil",
        ].sort(),
      );
      assert.equal(terms.inputPerMillion, "1");
      assert.equal(terms.provider, "fixture");
      assert.equal(JSON.stringify(terms).includes("private-"), false);
      assert.equal((await read(policy, "other"))[0].result, null);
      assert.equal((await read(randomUUID()))[0].result, null);
      for (const [role, value] of Object.entries(urls)) {
        if (role === "app_ai_budget_worker") continue;
        const client = postgres(value, { prepare: false, onnotice() {} });
        try {
          await assert.rejects(
            client`select app.ai_budget_policy_terms(${c.authority_id}::uuid,${policy}::uuid,'fixture')`,
            deny,
          );
        } finally {
          await client.end();
        }
      }
      await assert.rejects(worker`select * from app.ai_budget_policies`, deny);
      // A valid actor can read old terms, but a later policy switch cannot authorize its stale reservation.
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) select ${"terms-" + randomUUID()},'Terms fixture','active','public',current_date,now(),now()+interval '1 day' where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
      const auth = randomUUID();
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov319-${auth}@example.test`},now(),false,false)`;
      const [a] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Terms fixture','Terms fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
      await admin`select app.set_premium_ai_access(${a.identity_profile_id}::uuid,${a.identity_run_id}::uuid,${auth}::uuid,${randomUUID()}::uuid,0,true,'Policy proof test account','fixture-operator')`;
      await admin`select app.set_ai_budget_policy(${randomUUID()}::uuid,1,'{"enabled":false}'::jsonb)`;
      assert.equal((await read())[0].result, null);
      const reserved = await worker.begin(async (tx) => {
        await tx`select set_config('app.current_auth_user_id',${auth},true),set_config('app.current_profile_id',${a.identity_profile_id},true),set_config('app.current_run_id',${a.identity_run_id},true),set_config('app.current_run_role','member',true)`;
        return tx`select app.reserve_ai_budget(${randomUUID()}::uuid,${c.authority_id}::uuid,${policy}::uuid,'fixture',100,100) result`;
      });
      assert.equal(reserved[0].result.sendAllowed, false);
      const expires = randomUUID(),
        deadline = Date.now() + 1000;
      await admin`select app.set_ai_budget_policy(${expires}::uuid,2,${admin.json({ ...config, validUntil: new Date(deadline).toISOString() })}::jsonb)`;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, deadline - Date.now() + 20)),
      );
      assert.equal((await read(expires))[0].result, null);
      const active = randomUUID();
      await admin`select app.set_ai_budget_policy(${active}::uuid,3,${admin.json(config)}::jsonb)`;
      await admin`update app.ai_budget_control set suspended=true where singleton`;
      assert.equal((await read(active))[0].result, null);
    } finally {
      await admin.end();
      await worker.end();
    }
  },
);
