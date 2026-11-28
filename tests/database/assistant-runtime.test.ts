import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import { assistantConfig } from "@/server/assistant/config";
import { assistantCommand } from "@/server/assistant/service";
import {
  AssistantError,
  type AssistantDependencies,
} from "@/server/assistant/contracts";
import {
  reserveAssistantBudget,
  settleAssistantBudget,
  assistantPremium,
} from "@/server/db/assistant/repository";
import { withActorDatabaseContext } from "@/server/db/authorization/repository";
import { openAIProvider } from "@/server/assistant/providers/openai";
import { runAssistant } from "@/server/assistant/runtime";
import type { AssistantEvent, AssistantRequest } from "@/domain/assistant";
const url = process.env.DATABASE_TEST_URL;
test(
  "real restricted runtime budget ports before mocked provider dispatch",
  {
    skip:
      !url ||
      !/^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov303_[a-f0-9]{12}_(fresh|upgrade)$/.test(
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
      assert.match(u.username, /^mov303_[a-z_]+_[a-f0-9]{12}$/);
    }
    const admin = postgres(url!, { prepare: false, onnotice() {} });
    process.env.DATABASE_URL = urls.app_runtime;
    try {
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) select ${"assistant-" + randomUUID()},'Assistant fixture','active','public',current_date,now(),now()+interval '1 day' where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
      const auth = randomUUID();
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov303-${auth}@example.test`},now(),false,false)`;
      const [a] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Assistant fixture','Assistant fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
      const actor = {
        authUserId: auth,
        profileId: a.identity_profile_id as string,
        runId: a.identity_run_id as string,
        runRole: "member" as const,
      };
      await admin`select app.set_premium_ai_access(${actor.profileId}::uuid,${actor.runId}::uuid,${auth}::uuid,${randomUUID()}::uuid,0,true,'Assistant SQL fixture access','fixture-operator')`;
      const [control] = await admin`select * from app.ai_budget_control`;
      const policy = randomUUID();
      const basis = {
        enabled: true,
        environment: "local",
        provider: "openai",
        model: "gpt-6-luna",
        tier: "standard",
        currency: "USD",
        features: "text-tokens",
        inputPerMillion: 1,
        outputPerMillion: 1,
        eurPerCurrencyUnit: 1,
        extrasMultiplierPpm: 1000000,
        fixedNanoeur: 0,
        monthlyOverheadNanoeur: 0,
        validUntil: new Date(Date.now() + 3600000).toISOString(),
        reviewReference: "fixture-only-no-real-price",
        fxReference: "fixture-fx-bound",
        extrasReference: "fixture-all-extras",
        fundingReference: "fixture-no-funding",
        topologyReference: "fixture-single-environment",
      };
      await admin`select app.set_ai_budget_policy(${policy}::uuid,${control.revision},${admin.json(basis)}::jsonb)`;
      const config = assistantConfig({
        MOVX_ASSISTANT_ENABLED: "true",
        MOVX_ASSISTANT_PROFILES: actor.profileId,
        MOVX_ASSISTANT_SCOPE_KEY: Buffer.alloc(32, 8).toString("base64"),
        MOVX_ASSISTANT_ENVIRONMENT: "local",
        MOVX_ASSISTANT_AUTHORITY_ID: control.authority_id,
        MOVX_ASSISTANT_POLICY_ID: policy,
        MOVX_ASSISTANT_ACTIVATION_REVIEW: "fixture-review",
        MOVX_ASSISTANT_DATA_REVIEW: "fixture-data-review",
        OPENAI_API_KEY: "fixture-not-a-real-key",
        DATABASE_URL: urls.app_runtime,
        AI_BUDGET_WORKER_DATABASE_URL: urls.app_ai_budget_worker,
      })!;
      assert.ok(config);
      const scope = "c".repeat(64),
        principal = { scope, actor };
      let sends = 0,
        privateTools = 0;
      const provider = openAIProvider(config.key, async () => {
        sends++;
        // The provider is a pure wire mock, but admission MUST already be committed in real SQL.
        const [held] =
          await admin`select count(*) n from app.ai_budget_reservations r where not exists(select 1 from app.ai_budget_settlements s where s.operation_id=r.operation_id)`;
        assert.equal(held.n, "1");
        const event = {
          type: "response.completed",
          response: {
            id: "resp_" + randomUUID().replaceAll("-", ""),
            model: "gpt-6-luna",
            status: "completed",
            service_tier: "default",
            usage: { input_tokens: 10, output_tokens: 5 },
            output: [],
          },
        };
        return new Response(`data: ${JSON.stringify(event)}\n\n`, {
          headers: { "content-type": "text/event-stream" },
        });
      });
      const deps: AssistantDependencies = {
        authorize: async (expected) => {
          if (
            (expected && expected !== scope) ||
            !(await withActorDatabaseContext(actor, assistantPremium))
          )
            throw new AssistantError("denied");
          return principal;
        },
        provider: () => provider,
        tools: [],
        command: (p, turn, step) =>
          assistantCommand(config, p.scope, turn, step),
        reserve: (p, op, prepared, pv) =>
          reserveAssistantBudget(config, p.actor, op, prepared, pv),
        settle: (op, usage) =>
          settleAssistantBudget(config, op, usage, provider.billing),
      };
      const input: AssistantRequest = {
        turnId: randomUUID(),
        scope,
        channel: "chat",
        view: "coach",
        context: "general",
        messages: [{ role: "user", text: "Explain setup" }],
      };
      const run = async (r = input) => {
        const events: AssistantEvent[] = [];
        await runAssistant(
          r,
          deps,
          (e) => events.push(e),
          new AbortController().signal,
        );
        return events;
      };
      assert.equal((await run()).at(-1)?.type, "done");
      assert.equal(sends, 1);
      const [settled] =
        await admin`select spent_nanoeur,reserved_nanoeur from app.ai_budget_months where period=app.ai_budget_period(clock_timestamp())`;
      assert.equal(settled.spent_nanoeur, "15000");
      assert.equal(settled.reserved_nanoeur, "0");
      assert.equal((await run()).at(-1)?.code, "conflict");
      assert.equal(sends, 1);
      await admin`select app.set_premium_ai_access(${actor.profileId}::uuid,${actor.runId}::uuid,${auth}::uuid,${randomUUID()}::uuid,1,false,'Revoke assistant SQL fixture','fixture-operator')`;
      assert.equal(
        (await run({ ...input, turnId: randomUUID() })).at(-1)?.code,
        "denied",
      );
      assert.equal(sends, 1);
      await admin`select app.set_premium_ai_access(${actor.profileId}::uuid,${actor.runId}::uuid,${auth}::uuid,${randomUUID()}::uuid,2,true,'Restore assistant SQL fixture','fixture-operator')`;
      assert.equal(
        await reserveAssistantBudget(
          config,
          actor,
          randomUUID(),
          provider.prepare(input.messages, [], "general"),
          { ...provider, model: "different-model" },
        ),
        "unavailable",
      );
      const unsafe = { ...config, workerUrl: urls.app_runtime };
      await assert.rejects(
        reserveAssistantBudget(
          unsafe,
          actor,
          randomUUID(),
          provider.prepare(input.messages, [], "general"),
          provider,
        ),
        /unavailable/,
      );
      const masquerading = new URL(url!);
      masquerading.searchParams.set("options", "-c role=app_ai_budget_worker");
      await assert.rejects(
        reserveAssistantBudget(
          { ...config, workerUrl: masquerading.href },
          actor,
          randomUUID(),
          provider.prepare(input.messages, [], "general"),
          provider,
        ),
        /unavailable/,
      );
      const badUsage = openAIProvider(
        config.key,
        async () =>
          new Response(
            'data: {"type":"response.output_text.delta","delta":"unverified draft"}\n\n',
            { headers: { "content-type": "text/event-stream" } },
          ),
      );
      const unknownEvents: AssistantEvent[] = [];
      await runAssistant(
        { ...input, turnId: randomUUID() },
        {
          ...deps,
          provider: () => badUsage,
          tools: [
            {
              definition: {
                name: "private_tool",
                description: "fixture",
                parameters: {
                  type: "object",
                  properties: {},
                  required: [],
                  additionalProperties: false,
                },
              },
              mutation: false,
              parse: () => ({}),
              allowed: () => true,
              execute: async () => {
                privateTools++;
                return { state: "ready" };
              },
            },
          ],
        },
        (e) => unknownEvents.push(e),
        new AbortController().signal,
      );
      assert.equal(unknownEvents.at(-1)?.code, "unknown");
      assert.equal(privateTools, 0);
      const [unknown] =
        await admin`select count(*) n from app.ai_budget_unknowns`;
      assert.equal(unknown.n, "1");
      const [remaining] =
        await admin`select reserved_nanoeur from app.ai_budget_months where period=app.ai_budget_period(clock_timestamp())`;
      assert.equal(remaining.reserved_nanoeur, "923024000");
    } finally {
      await admin.end();
    }
  },
);
