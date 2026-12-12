import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type postgres from "postgres";
import type { AssistantConfig } from "@/server/assistant/config";
import { settleAssistantBudget } from "@/server/db/assistant/repository";
import { openAIProvider } from "@/server/assistant/providers/openai";

test("cache settlement survives either side of a SQL rolling deployment and probes once per leased connection", async () => {
  for (const installed of [false, true]) {
    const calls: { sql: string; args: unknown[] }[] = [];
    const client = Object.assign(
      async (parts: TemplateStringsArray, ...args: unknown[]) => {
        const sql = parts.join("?");
        calls.push({ sql, args });
        if (sql.includes("pg_catalog.pg_roles r"))
          return [{ worker: true, unsafe: false }];
        if (sql.includes("to_regprocedure")) return [{ supported: installed }];
        return [{ value: { state: "settled" } }];
      },
      { json: (value: unknown) => value },
    ) as unknown as postgres.Sql;
    const config = {
      authority: randomUUID(),
      provider: "openai",
      model: "gpt-6-luna",
    } as AssistantConfig;
    for (const counts of [
      { cachedInputTokens: 6, cacheWriteInputTokens: 2 },
      { cachedInputTokens: 0, cacheWriteInputTokens: 0 },
    ])
      assert.equal(
        await settleAssistantBudget(
          config,
          randomUUID(),
          {
            reference: randomUUID(),
            inputTokens: 10,
            outputTokens: 5,
            ...counts,
          },
          { tier: "standard", currency: "USD", features: "text-tokens" },
          client,
        ),
        true,
      );
    assert.equal(
      calls.filter((x) => x.sql.includes("to_regprocedure")).length,
      1,
    );
    const settlements = calls.filter((x) =>
      x.sql.includes("select app.settle_ai_budget"),
    );
    assert.equal(settlements.length, 2);
    for (const call of settlements) {
      assert.equal(call.sql.includes("with_cache"), installed);
      const payload = call.args[2] as Record<string, unknown>;
      assert.equal(payload.inputTokens, 10);
      assert.equal("cachedInputTokens" in payload, installed);
      assert.equal("cacheWriteInputTokens" in payload, installed);
    }
  }
});

test("reviewed current base USD prices are accepted without accepting an unpriced model/tier", () => {
  const provider = openAIProvider("unused", async () => {
    throw Error("No paid request");
  });
  const terms = {
    provider: "openai",
    model: "gpt-6-luna",
    tier: "standard",
    currency: "USD",
    features: "text-tokens",
    inputPerMillion: "0.10",
    outputPerMillion: "0.50",
  };
  assert.equal(provider.acceptsCostBasis(terms), true);
  for (const patch of [
    { inputPerMillion: "0.099" },
    { outputPerMillion: "0.499" },
    { currency: "EUR" },
    { tier: "priority" },
    { features: "audio-tokens" },
  ])
    assert.equal(provider.acceptsCostBasis({ ...terms, ...patch }), false);
});
