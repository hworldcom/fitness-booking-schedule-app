import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const url = process.env.DATABASE_TEST_URL;
const allowed =
  !!url &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov316_[a-f0-9]{12}_(fresh|upgrade)$/.test(
    url,
  ) &&
  process.env.AI_BUDGET_TEST_VALIDITY_DAYS === "30";

test(
  "30-day owner publication preserves prior charges, receipts and suspension",
  { skip: !allowed },
  async () => {
    const db = postgres(url!, { max: 1, prepare: false, onnotice() {} });
    try {
      const [control] = await db`select * from app.ai_budget_control`;
      const [prior] =
        await db`select config from app.ai_budget_policies where config->>'enabled'='true' order by revision desc limit 1`;
      assert.ok(prior);
      const deadline = async (seconds: number) =>
        (
          await db`select to_char((clock_timestamp() at time zone 'UTC') + ${seconds} * interval '1 second','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') value`
        )[0].value as string;
      for (const seconds of [25 * 3600, 30 * 86400]) {
        const config = { ...prior.config, validUntil: await deadline(seconds) };
        await db`select app.validate_ai_budget_policy(${db.json(config)}::jsonb)`;
      }
      for (const seconds of [-1, 30 * 86400 + 60, 31 * 86400]) {
        const config = { ...prior.config, validUntil: await deadline(seconds) };
        await assert.rejects(
          db`select app.validate_ai_budget_policy(${db.json(config)}::jsonb)`,
          (error: unknown) =>
            error instanceof postgres.PostgresError && error.code === "22023",
        );
      }
      const history = async () => {
        const result: Record<string, unknown> = {};
        for (const table of [
          "ai_budget_months",
          "ai_budget_reservations",
          "ai_budget_settlements",
          "ai_budget_unknowns",
        ])
          result[table] = await db.unsafe(
            `select to_jsonb(x) value from app.${table} x order by to_jsonb(x)::text`,
          );
        return result;
      };
      const before = await history();
      const policies = (
        await db`select * from app.ai_budget_policies order by revision`
      ).map((row) => ({ ...row }));
      assert.ok(policies.length > 0);
      assert.ok((before.ai_budget_reservations as unknown[]).length > 0);
      assert.ok((before.ai_budget_settlements as unknown[]).length > 0);
      assert.ok((before.ai_budget_unknowns as unknown[]).length > 0);
      const config = {
        ...prior.config,
        validUntil: await deadline(30 * 86400),
      };
      const operation = randomUUID();
      const publish = (revision = control.revision) =>
        db`select app.set_ai_budget_policy(${operation}::uuid,${revision},${db.json(config)}::jsonb) value`;
      const [receipt] = await publish();
      assert.equal(receipt.value.revision, control.revision + 1);
      assert.deepEqual((await publish())[0], receipt);
      await assert.rejects(
        db`select app.set_ai_budget_policy(${operation}::uuid,${control.revision},${db.json({ ...config, validUntil: await deadline(29 * 86400) })}::jsonb)`,
        (error: unknown) =>
          error instanceof postgres.PostgresError && error.code === "40001",
      );
      const [after] = await db`select * from app.ai_budget_control`;
      assert.deepEqual(
        { ...after, policy_id: control.policy_id, revision: control.revision },
        { ...control },
      );
      assert.deepEqual(await history(), before);
      assert.deepEqual(
        (await db`select * from app.ai_budget_policies order by revision`)
          .slice(0, policies.length)
          .map((row) => ({ ...row })),
        policies,
      );
      assert.equal(
        after.suspended,
        true,
        "Policy renewal must not clear the existing overrun latch",
      );
    } finally {
      await db.end();
    }
  },
);
