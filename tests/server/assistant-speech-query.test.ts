import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { currentSpeechAccess } from "@/server/db/assistant/speech-access-repository";
import {
  ActorContextRejectedError,
  type ActorDatabaseTransaction,
} from "@/server/db/authorization/repository";
import { AssistantError } from "@/server/assistant/contracts";

const actor = {
  authUserId: randomUUID(),
  profileId: randomUUID(),
  runId: randomUUID(),
  runRole: "member" as const,
};
const row = {
  role: "member",
  is_demo: false,
  application_status: "approved",
  premium: { premium: true, revision: 1 },
  budget: { state: "ready", resetsAt: "2027-01-01T00:00:00Z" },
};
function fixture(rows: unknown[] = [row]) {
  const queries: ReturnType<PgDialect["sqlToQuery"]>[] = [];
  const tx = {
    execute: async (query: SQL) => {
      queries.push(new PgDialect().sqlToQuery(query));
      return rows;
    },
  } as unknown as ActorDatabaseTransaction;
  return { tx, queries };
}

test("initial speech eligibility uses one parameterized query and no display projection", async () => {
  const f = fixture();
  assert.deepEqual(await currentSpeechAccess(f.tx, actor, true), {
    coachStatus: "approved",
    premium: true,
    budgetState: "ready",
  });
  assert.equal(f.queries.length, 1);
  const query = f.queries[0];
  assert.match(query.sql, /app.current_premium_ai_access\(\)/);
  assert.match(query.sql, /app.current_ai_budget_status\(\)/);
  assert.doesNotMatch(
    query.sql,
    /portrait|avatar|display_name|decision_reason/i,
  );
  assert.doesNotMatch(query.sql, new RegExp(actor.profileId));
  assert.deepEqual(query.params, [actor.runId, actor.profileId, actor.runId]);
});

test("final speech eligibility omits budget readiness and preserves each coach status", async () => {
  for (const status of [null, "pending", "approved", "rejected", "suspended"]) {
    const f = fixture([{ ...row, application_status: status, budget: null }]);
    assert.deepEqual(await currentSpeechAccess(f.tx, actor, false), {
      coachStatus: status ?? "not-applied",
      premium: true,
    });
    assert.equal(f.queries.length, 1);
    assert.doesNotMatch(f.queries[0].sql, /current_ai_budget_status/);
  }
  const demo = fixture([{ ...row, is_demo: true }]);
  assert.equal(
    (await currentSpeechAccess(demo.tx, actor, false)).coachStatus,
    "demo",
  );
  const noPremium = fixture([{ ...row, premium: { premium: false } }]);
  assert.equal(
    (await currentSpeechAccess(noPremium.tx, actor, true)).premium,
    false,
  );
});

test("missing, duplicate, foreign-role and malformed eligibility never grant speech access", async () => {
  for (const rows of [[], [row, row], [{ ...row, role: "operator" }]]) {
    await assert.rejects(
      currentSpeechAccess(fixture(rows).tx, actor, true),
      ActorContextRejectedError,
    );
  }
  for (const patch of [
    { premium: null },
    { premium: { premium: "true" } },
    { budget: null },
    { budget: { state: "unexpected" } },
    { budget: { state: "ready", resetsAt: "invalid" } },
    { budget: { state: "ready", privateField: "unexpected" } },
    { is_demo: "true" },
    { application_status: "unexpected" },
  ]) {
    await assert.rejects(
      currentSpeechAccess(fixture([{ ...row, ...patch }]).tx, actor, true),
      (error) =>
        error instanceof AssistantError && error.code === "unavailable",
    );
  }
});

test("failed eligibility SQL is not interpreted as empty data or a denied entitlement", async () => {
  const failure = Error("fixture database failure");
  const tx = {
    execute: async () => {
      throw failure;
    },
  } as unknown as ActorDatabaseTransaction;
  await assert.rejects(
    currentSpeechAccess(tx, actor, true),
    (error) => error === failure,
  );
});
