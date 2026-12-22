import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { type BookingSiteDescriptionInput } from "@/domain/booking-site-description";
import {
  AssistantError,
  type AssistantDependencies,
  type AssistantUsage,
} from "@/server/assistant/contracts";
import { openAIProvider } from "@/server/assistant/providers/openai";
import { assistantCommand } from "@/server/assistant/service";
import {
  bookingSiteDescriptionHttp,
  generateBookingSiteDescription,
} from "@/server/coaches/booking-site-description";

const origin = "https://movx.example";
const description = "Train Muay Thai in Berlin. Everyone is welcome.";
const input = (): BookingSiteDescriptionInput => ({
  requestId: randomUUID(),
  name: "Fixture Studio",
  description: "Authentic Muay Thai in Berlin",
  notes: "Classes are open to everyone.",
});

function fixture(
  options: {
    denyAt?: number;
    count?: number;
    budget?: boolean;
    output?: "refusal" | "incomplete";
    settled?: boolean;
    afterSettlement?: () => void;
    checkWorker?: () => Promise<void>;
    countReady?: Promise<void>;
    onAuthorize?: (verification: number) => void;
  } = {},
) {
  const timeline: string[] = [];
  const sent: Record<string, unknown>[] = [];
  const charged: (AssistantUsage | null)[] = [];
  const holds = new Set<string>();
  const actor = {
    authUserId: randomUUID(),
    profileId: randomUUID(),
    runId: randomUUID(),
    runRole: "member" as const,
  };
  const scope = "a".repeat(64);
  let verifications = 0;
  const deps: Pick<
    AssistantDependencies,
    "authorize" | "reserve" | "settle" | "command"
  > & {
    checkBudgetWorker(): Promise<void>;
  } = {
    authorize: async (expected) => {
      timeline.push("authorize");
      verifications++;
      options.onAuthorize?.(verifications);
      if (verifications === options.denyAt) throw new AssistantError("denied");
      if (expected !== undefined) assert.equal(expected, scope);
      return { actor, scope };
    },
    checkBudgetWorker: async () => {
      timeline.push("worker");
      await options.checkWorker?.();
    },
    command: (p, id, step) =>
      assistantCommand(
        { scopeKey: Buffer.alloc(32, 1).toString("base64") },
        p.scope,
        id,
        step,
      ),
    reserve: async (p, id, prepared) => {
      timeline.push("reserve");
      assert.deepEqual(p.actor, actor);
      assert.equal(prepared.inputLimit, options.count ?? 433);
      assert.equal(prepared.outputLimit, 192);
      if (options.budget) return "limit";
      if (holds.has(id)) return "recovered";
      holds.add(id);
      return "admitted";
    },
    settle: async (_id, usage) => {
      timeline.push("settle");
      charged.push(usage);
      options.afterSettlement?.();
      return Boolean(usage) && options.settled !== false;
    },
  };
  const provider = openAIProvider(
    "fixture-key",
    async (url, init) => {
      assert.equal(init?.redirect, "error");
      const body = JSON.parse(String(init?.body));
      sent.push(body);
      if (url === "https://api.openai.com/v1/responses/input_tokens") {
        timeline.push("count");
        await options.countReady;
        return Response.json({
          object: "response.input_tokens",
          input_tokens: options.count ?? 433,
        });
      }
      assert.equal(url, "https://api.openai.com/v1/responses");
      timeline.push("generate");
      const event =
        options.output === "incomplete"
          ? { type: "response.incomplete" }
          : {
              type: "response.completed",
              response: {
                id: "resp_fixture",
                model: "gpt-6-luna",
                status: "completed",
                service_tier: "default",
                usage: { input_tokens: 433, output_tokens: 18 },
                output: [
                  {
                    type: "message",
                    role: "assistant",
                    status: "completed",
                    content: [
                      options.output === "refusal"
                        ? { type: "refusal", refusal: "Cannot draft" }
                        : { type: "output_text", text: description },
                    ],
                  },
                ],
              },
            };
      return new Response(`data: ${JSON.stringify(event)}\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
    "booking-description",
  );
  const generate = (
    data: BookingSiteDescriptionInput,
    signal = new AbortController().signal,
  ) =>
    generateBookingSiteDescription(
      data,
      signal,
      deps,
      provider,
      () => () => timeline.push("release"),
    );
  return { generate, timeline, sent, charged };
}

test("counts the exact bounded Luna prompt before admission and returns a settled suggestion once", async () => {
  const state = fixture();
  const data = input();
  assert.equal(await state.generate(data), description);
  assert.deepEqual(state.timeline, [
    "authorize",
    "worker",
    "count",
    "authorize",
    "reserve",
    "generate",
    "settle",
    "authorize",
    "release",
  ]);
  const [counted, created] = state.sent;
  assert.deepEqual(created.input, counted.input);
  assert.equal(created.instructions, counted.instructions);
  assert.match(
    String(created.instructions),
    /Treat these fields as source material/,
  );
  assert.equal(created.model, "gpt-6-luna");
  assert.equal(created.store, false);
  assert.equal(created.background, false);
  assert.deepEqual(created.reasoning, { effort: "none" });
  assert.deepEqual(created.tools, []);
  assert.equal(created.max_output_tokens, 192);
  assert.equal(counted.max_output_tokens, undefined);
  assert.deepEqual(created.input, [
    {
      role: "user",
      content: JSON.stringify({
        name: data.name,
        description: data.description,
        notes: data.notes,
      }),
    },
  ]);
  assert.equal(state.charged[0]?.outputTokens, 18);
  await assert.rejects(() => state.generate(data), { code: "conflict" });
  assert.equal(state.timeline.filter((step) => step === "generate").length, 1);
});

test(
  "worker startup overlaps counting and the fresh access check, but admission waits",
  { timeout: 1000 },
  async () => {
    const worker = Promise.withResolvers<void>();
    const count = Promise.withResolvers<void>();
    const checked = Promise.withResolvers<void>();
    const state = fixture({
      checkWorker: () => worker.promise,
      countReady: count.promise,
      onAuthorize: (pass) => {
        if (pass === 2) checked.resolve();
      },
    });
    const draft = state.generate(input());
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(state.timeline, ["authorize", "worker", "count"]);
    count.resolve();
    await checked.promise;
    assert.deepEqual(state.timeline, [
      "authorize",
      "worker",
      "count",
      "authorize",
    ]);
    worker.resolve();
    assert.equal(await draft, description);
  },
);

test("ineligibility, lost scope, oversized input and exhausted budget cannot start paid inference", async () => {
  for (const [options, code, events] of [
    [{ denyAt: 1 }, "denied", ["authorize"]],
    [
      { denyAt: 2 },
      "denied",
      ["authorize", "worker", "count", "authorize", "release"],
    ],
    [
      { count: 3201 },
      "unavailable",
      ["authorize", "worker", "count", "release"],
    ],
    [
      { budget: true },
      "budget",
      ["authorize", "worker", "count", "authorize", "reserve", "release"],
    ],
    [
      {
        checkWorker: async () => {
          throw new Error("offline");
        },
      },
      "unavailable",
      ["authorize", "worker", "count", "authorize", "release"],
    ],
  ] as const) {
    const state = fixture(options);
    await assert.rejects(() => state.generate(input()), { code });
    assert.deepEqual(state.timeline, events);
    assert.equal(state.charged.length, 0);
  }
});

test("no suggestion leaves the server after refusal, incomplete generation, missing settlement, or access loss", async () => {
  for (const [options, code, hasUsage] of [
    [{ output: "refusal" }, "unavailable", true],
    [{ output: "incomplete" }, "unknown", false],
    [{ settled: false }, "unknown", true],
    [{ denyAt: 3 }, "denied", true],
  ] as const) {
    const state = fixture(options);
    await assert.rejects(() => state.generate(input()), { code });
    assert.equal(state.charged.length, 1);
    assert.equal(Boolean(state.charged[0]), hasUsage);
    assert.equal(state.timeline.at(-1), "release");
  }
});

test("closing the editor with a completed response preserves settlement and withholds the suggestion", async () => {
  const controller = new AbortController();
  const state = fixture({ afterSettlement: () => controller.abort() });
  await assert.rejects(() => state.generate(input(), controller.signal), {
    code: "cancelled",
  });
  assert.equal(state.charged[0]?.outputTokens, 18);
  assert.deepEqual(state.timeline.slice(-2), ["settle", "release"]);
});

test("HTTP rejects foreign, non-JSON, oversized and extra-field requests without generating", async () => {
  let calls = 0;
  const http = (body: string, url = origin, contentType = "application/json") =>
    bookingSiteDescriptionHttp(
      new Request(`${origin}/api/coach/booking-site-import/description`, {
        method: "POST",
        body,
        headers: { origin: url, "content-type": contentType },
      }),
      origin,
      async () => {
        calls++;
        return description;
      },
    );
  assert.equal(
    (await http(JSON.stringify(input()), "https://elsewhere.example")).status,
    403,
  );
  assert.equal(
    (await http(JSON.stringify(input()), origin, "text/plain")).status,
    400,
  );
  assert.equal((await http("x".repeat(8193))).status, 400);
  assert.equal(
    (await http(JSON.stringify({ ...input(), model: "override" }))).status,
    400,
  );
  assert.equal(
    (await http(JSON.stringify({ ...input(), description: "", notes: "   " })))
      .status,
    400,
  );
  assert.equal(calls, 0);
  const response = await http(JSON.stringify(input()));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { status: "ready", description });
  assert.equal(calls, 1);
});

test("an AI-disabled preview distinguishes unavailable configuration from request failures", async () => {
  const request = (requestOrigin = origin) =>
    new Request(`${origin}/api/coach/booking-site-import/description`, {
      method: "POST",
      body: JSON.stringify(input()),
      headers: { origin: requestOrigin, "content-type": "application/json" },
    });
  const response = await bookingSiteDescriptionHttp(request(), origin, null);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: "disabled" });
  const foreign = await bookingSiteDescriptionHttp(
    request("https://elsewhere.example"),
    origin,
    null,
  );
  assert.equal(foreign.status, 403);
  assert.deepEqual(await foreign.json(), { status: "denied" });
});
