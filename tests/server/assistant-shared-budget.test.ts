import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { assistantConfig } from "@/server/assistant/config";
import { requestBudgetAccess } from "@/server/assistant/request-access";
import { AssistantError } from "@/server/assistant/contracts";
import type { AuthorizedActor } from "@/server/authorization/contracts";

const actor: AuthorizedActor = {
  authUserId: randomUUID(),
  profileId: randomUUID(),
  runId: randomUUID(),
  runRole: "member" as const,
};
const env = {
  MOVX_ASSISTANT_ENABLED: "true",
  MOVX_ASSISTANT_PROFILES: actor.profileId,
  MOVX_ASSISTANT_SCOPE_KEY: Buffer.alloc(32, 8).toString("base64"),
  MOVX_ASSISTANT_ENVIRONMENT: "uat-shared",
  MOVX_ASSISTANT_AUTHORITY_ID: randomUUID(),
  MOVX_ASSISTANT_POLICY_ID: randomUUID(),
  MOVX_ASSISTANT_ACTIVATION_REVIEW: "fixture-shared-review",
  MOVX_ASSISTANT_DATA_REVIEW: "fixture-private-data",
  OPENAI_API_KEY: "fixture-key-never-used",
  MOVX_HOSTED_ENVIRONMENT: "prod",
  NEXT_PUBLIC_SITE_URL: "https://movx.club",
  NEXT_PUBLIC_SUPABASE_URL: "https://yltijwebedkraypgkqmc.supabase.co",
  MOVX_ASSISTANT_BUDGET_TOPOLOGY: "shared-dev",
  DATABASE_URL:
    "postgresql://movx_prod_runtime_login.yltijwebedkraypgkqmc:fixture@aws-prod.pooler.supabase.com:6543/postgres",
  AI_BUDGET_WORKER_DATABASE_URL:
    "postgresql://movx_prod_shared_ai_login.mdzidiqosxbghmfyxphb:fixture@aws-dev.pooler.supabase.com:6543/postgres",
};
test("shared financial topology is explicit and pins prod domain runtime and dev financial login", () => {
  const c = assistantConfig(env);
  assert.equal(c?.sharedBudget, true);
  assert.equal(
    new URL(c!.workerUrl).username,
    "movx_prod_shared_ai_login.mdzidiqosxbghmfyxphb",
  );
  for (const patch of [
    { MOVX_ASSISTANT_BUDGET_TOPOLOGY: "unknown" },
    { MOVX_ASSISTANT_BUDGET_TOPOLOGY: "same-dataset" },
    { MOVX_HOSTED_ENVIRONMENT: "dev" },
    { NEXT_PUBLIC_SITE_URL: "https://uat.movx.club" },
    { NEXT_PUBLIC_SUPABASE_URL: "https://mdzidiqosxbghmfyxphb.supabase.co" },
    {
      DATABASE_URL: env.DATABASE_URL.replace(
        "movx_prod_runtime_login",
        "postgres",
      ),
    },
    {
      DATABASE_URL: env.DATABASE_URL.replace(
        "yltijwebedkraypgkqmc",
        "mdzidiqosxbghmfyxphb",
      ),
    },
    ...["movx_prod_shared_ai_login", "postgres", "movx_dev_runtime_login"].map(
      (name) => ({
        AI_BUDGET_WORKER_DATABASE_URL:
          env.AI_BUDGET_WORKER_DATABASE_URL.replace(
            "movx_prod_shared_ai_login.mdzidiqosxbghmfyxphb",
            name,
          ),
      }),
    ),
    {
      AI_BUDGET_WORKER_DATABASE_URL: env.AI_BUDGET_WORKER_DATABASE_URL.replace(
        "mdzidiqosxbghmfyxphb",
        "yltijwebedkraypgkqmc",
      ),
    },
    {
      AI_BUDGET_WORKER_DATABASE_URL: env.AI_BUDGET_WORKER_DATABASE_URL.replace(
        "6543",
        "5432",
      ),
    },
    {
      AI_BUDGET_WORKER_DATABASE_URL: env.AI_BUDGET_WORKER_DATABASE_URL.replace(
        "aws-dev.pooler.supabase.com",
        "other.invalid",
      ),
    },
    {
      AI_BUDGET_WORKER_DATABASE_URL:
        env.AI_BUDGET_WORKER_DATABASE_URL + "?sslmode=disable",
    },
  ])
    assert.equal(
      assistantConfig({ ...env, ...patch }),
      null,
      JSON.stringify(Object.keys(patch)),
    );
});
test("same-dataset default keeps the local connection contract without a shared flag", () => {
  const c = assistantConfig({
    ...env,
    MOVX_ASSISTANT_BUDGET_TOPOLOGY: undefined,
    DATABASE_URL: "postgresql://runtime:fixture@127.0.0.1:55322/fixture",
    AI_BUDGET_WORKER_DATABASE_URL:
      "postgresql://budget:fixture@127.0.0.1:55322/fixture",
  });
  assert.ok(c);
  assert.equal(c.sharedBudget, undefined);
});
test("the localhost shared budget authorizes the coach drafting routes for one Docker profile", () => {
  const local = {
    ...env,
    NODE_ENV: "development",
    MOVX_HOSTED_ENVIRONMENT: undefined,
    NEXT_PUBLIC_SITE_URL: "http://localhost:3100",
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321",
    MOVX_ASSISTANT_BUDGET_TOPOLOGY: "local-description-shared-dev",
    DATABASE_URL:
      "postgresql://repx_runtime_login:fixture@127.0.0.1:55322/postgres",
    AI_BUDGET_WORKER_DATABASE_URL:
      "postgresql://movx_local_description_ai_login.mdzidiqosxbghmfyxphb:fixture@aws-dev.pooler.supabase.com:6543/postgres",
  };
  const sessionEnabled = {
    ...local,
    MOVX_SESSION_DESCRIPTION_AI_ENABLED: "true",
  };
  assert.equal(assistantConfig(local), null);
  assert.equal(assistantConfig(local, "session-description"), null);
  assert.equal(assistantConfig(sessionEnabled), null);
  assert.equal(assistantConfig(sessionEnabled, "gym-description"), null);
  assert.equal(
    assistantConfig(local, "booking-description")?.sharedBudget,
    true,
  );
  assert.equal(
    assistantConfig(sessionEnabled, "session-description")?.sharedBudget,
    true,
  );
  for (const patch of [
    { NODE_ENV: "production" },
    { MOVX_HOSTED_ENVIRONMENT: "dev" },
    { MOVX_ASSISTANT_ENABLED: "false" },
    { NEXT_PUBLIC_SITE_URL: "http://localhost:3217" },
    { NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL },
    { NEXT_PUBLIC_SUPABASE_URL: local.NEXT_PUBLIC_SUPABASE_URL + "/auth/v1" },
    { MOVX_ASSISTANT_PROFILES: "" },
    { MOVX_ASSISTANT_PROFILES: `${actor.profileId},${randomUUID()}` },
    { MOVX_ASSISTANT_ENVIRONMENT: "local" },
    { DATABASE_URL: env.DATABASE_URL },
    {
      DATABASE_URL: local.DATABASE_URL.replace(
        "repx_runtime_login",
        "postgres",
      ),
    },
    {
      DATABASE_URL: local.DATABASE_URL.replace("55322", "5432"),
    },
    { AI_BUDGET_WORKER_DATABASE_URL: env.AI_BUDGET_WORKER_DATABASE_URL },
    {
      AI_BUDGET_WORKER_DATABASE_URL:
        local.AI_BUDGET_WORKER_DATABASE_URL.replace(
          "mdzidiqosxbghmfyxphb",
          "yltijwebedkraypgkqmc",
        ),
    },
    {
      AI_BUDGET_WORKER_DATABASE_URL:
        local.AI_BUDGET_WORKER_DATABASE_URL + "?sslmode=disable",
    },
  ]) {
    assert.equal(
      assistantConfig({ ...local, ...patch }, "booking-description"),
      null,
      JSON.stringify(Object.keys(patch)),
    );
    assert.equal(
      assistantConfig({ ...sessionEnabled, ...patch }, "session-description"),
      null,
      JSON.stringify(Object.keys(patch)),
    );
  }
});
test("session drafting keeps its explicit opt-in on the existing hosted configuration", () => {
  assert.equal(assistantConfig(env, "session-description"), null);
  assert.equal(
    assistantConfig(
      { ...env, MOVX_SESSION_DESCRIPTION_AI_ENABLED: "true" },
      "session-description",
    )?.sharedBudget,
    true,
  );
});
test("remote readiness for a verified actor is independent of Premium and coach approval", async () => {
  const c = assistantConfig(env)!,
    access = { coachStatus: "approved" as const, premium: true };
  let reads = 0;
  const remote = async (config: typeof c, value: typeof actor) => {
    reads++;
    assert.equal(config, c);
    assert.equal(value, actor);
    return { state: "ready", resetsAt: "2027-01-01T00:00:00Z" };
  };
  assert.deepEqual(await requestBudgetAccess(c, actor, access, true, remote), {
    ...access,
    budgetState: "ready",
  });
  assert.equal(reads, 1);
  for (const enrolled of [
    { ...access, premium: false },
    { ...access, coachStatus: "pending" as const },
    { ...access, coachStatus: "not-applied" as const },
  ])
    assert.deepEqual(
      await requestBudgetAccess(c, actor, enrolled, true, remote),
      { ...enrolled, budgetState: "ready" },
    );
  assert.equal(
    await requestBudgetAccess(c, actor, access, false, remote),
    access,
  );
  assert.equal(
    await requestBudgetAccess(
      { ...c, sharedBudget: undefined },
      actor,
      access,
      true,
      remote,
    ),
    access,
  );
  assert.equal(reads, 4);
});
test("central exhaustion is propagated and remote failure cannot become ready", async () => {
  const c = assistantConfig(env)!,
    access = { coachStatus: "approved" as const, premium: true };
  assert.equal(
    (
      await requestBudgetAccess(c, actor, access, true, async () => ({
        state: "exhausted",
      }))
    ).budgetState,
    "exhausted",
  );
  const unavailable = new AssistantError("unavailable");
  await assert.rejects(
    requestBudgetAccess(c, actor, access, true, async () => {
      throw unavailable;
    }),
    (error) => error === unavailable,
  );
});
