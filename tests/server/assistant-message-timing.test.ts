import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { assistantHttp } from "@/server/assistant/http";
import { prepareAssistantRun } from "@/server/assistant/runtime";
import { createAssistantRequest } from "@/server/assistant/request-dependencies";
import type { AssistantConfig } from "@/server/assistant/config";
import type { DatabaseConnection } from "@/server/db/client";
import type postgres from "postgres";
import { parseAssistantRequest } from "@/domain/assistant";
import {
  createMessageTiming,
  type MessageTimingRecord,
} from "@/server/assistant/message-timing";
import {
  AssistantError,
  type AssistantDependencies,
  type AssistantTool,
} from "@/server/assistant/contracts";
const origin = "http://localhost:3217",
  scope = "a".repeat(64),
  actor = {
    authUserId: randomUUID(),
    profileId: randomUUID(),
    runId: randomUUID(),
    runRole: "member" as const,
  };
const request = (signal?: AbortSignal) =>
  new Request(origin + "/api/assistant", {
    method: "POST",
    signal,
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({
      turnId: randomUUID(),
      scope,
      channel: "chat",
      view: "coach",
      context: "general",
      messages: [{ role: "user", text: "Private fixture request" }],
    }),
  });
function fixture(tool = false, report?: (value: MessageTimingRecord) => void) {
  let clock = 0,
    passes = 0;
  const records: MessageTimingRecord[] = [],
    charges: unknown[] = [];
  const timing = createMessageTiming({
    now: () => clock,
    report: report ?? ((v) => records.push(v)),
  });
  const read: AssistantTool = {
    definition: {
      name: "read_fixture",
      description: "Read fixture",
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
      clock += 11;
      return { state: "ready", data: { label: "Private fixture result" } };
    },
  };
  const deps: AssistantDependencies = {
    authorize: async () => {
      clock += 10;
      return { scope, actor };
    },
    command: () => randomUUID(),
    tools: tool ? [read] : [],
    reserve: async () => {
      clock += 5;
      return "admitted";
    },
    settle: async (_id, value) => {
      clock += 3;
      charges.push(value);
      return true;
    },
    provider: () => ({
      id: "fixture",
      model: "fixture",
      billing: { tier: "standard", currency: "USD", features: "text-tokens" },
      acceptsCostBasis: () => true,
      prepare() {
        const pass = passes++;
        return {
          inputLimit: 100,
          outputLimit: 100,
          async *stream() {
            clock += 7;
            const calls =
              tool && pass === 0
                ? [{ id: "fixture-call", name: "read_fixture", args: {} }]
                : [];
            if (!calls.length)
              yield { type: "text" as const, text: "Private fixture answer" };
            yield {
              type: "complete" as const,
              calls,
              usage: {
                reference: "private-fixture-reference",
                inputTokens: 1,
                outputTokens: 1,
              },
            };
          },
        };
      },
    }),
  };
  return { deps, timing, records, charges };
}

test("message timing covers the completed stream, repeated auth and two provider/tool passes", async () => {
  const f = fixture(true);
  const response = await assistantHttp(
    request(),
    origin,
    f.deps,
    () => () => {},
    45000,
    f.timing,
  );
  const output = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(output, /Private fixture answer/);
  assert.equal(f.records.length, 1);
  assert.deepEqual(f.records[0], {
    kind: "message",
    outcome: "ready",
    totalMs: 71,
    phases: {
      body: 0,
      "http-authorize": 10,
      prepare: 0,
      "provider-authorize": 10,
      admission: 10,
      provider: 14,
      settlement: 6,
      "tool-validation": 0,
      "tool-authorize": 10,
      "tool-execute": 11,
      orchestration: 0,
    },
    milestones: { "stream-start": 10, "first-tool": 46, "first-text": 68 },
    counts: { authorizations: 3, providerCalls: 2, toolCalls: 1 },
  });
  assert.equal(f.charges.length, 2);
  for (const value of [
    scope,
    actor.authUserId,
    "Private fixture",
    "private-fixture-reference",
    "read_fixture",
  ])
    assert.equal(JSON.stringify(f.records).includes(value), false);
  f.timing.finish();
  assert.equal(f.records.length, 1);
});

test("prepared server runs are single-use, cancel before billing, and reauthorize later inference", async () => {
  const input = parseAssistantRequest(await request().json())!;
  const f = fixture();
  const prepared = await prepareAssistantRun(
    input,
    f.deps,
    new AbortController().signal,
  );
  await prepared.run(() => {});
  await assert.rejects(
    prepared.run(() => {}),
    (e) => e instanceof AssistantError && e.code === "invalid",
  );
  assert.equal(f.charges.length, 1);
  const cancelled = fixture(),
    abort = new AbortController();
  const late = await prepareAssistantRun(input, cancelled.deps, abort.signal);
  abort.abort();
  await late.run(() => {});
  assert.equal(cancelled.charges.length, 0);
  const revoked = fixture(true);
  let checks = 0;
  const deps = {
    ...revoked.deps,
    authorize: async () => {
      if (++checks === 3) throw new AssistantError("denied");
      return { scope, actor };
    },
  };
  const response = await assistantHttp(
    request(),
    origin,
    deps,
    () => () => {},
    45000,
    revoked.timing,
  );
  assert.match(await response.text(), /"code":"denied"/);
  assert.equal(revoked.charges.length, 1);
  assert.equal(revoked.records[0].counts.providerCalls, 1);
});

test("message diagnostics preserve HTTP denial and cannot fail a successful stream", async () => {
  const denied = fixture();
  denied.deps = {
    ...denied.deps,
    authorize: async () => {
      throw new AssistantError("denied");
    },
  };
  assert.equal(
    (
      await assistantHttp(
        request(),
        origin,
        denied.deps,
        () => () => {},
        45000,
        denied.timing,
      )
    ).status,
    403,
  );
  assert.equal(denied.records[0].outcome, "denied");
  const f = fixture(false, () => {
    throw Error("private sink failure");
  });
  const response = await assistantHttp(
    request(),
    origin,
    f.deps,
    () => () => {},
    45000,
    f.timing,
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /"type":"done"/);
  assert.equal(f.charges.length, 1);
});

test("message cancellation still waits for independent unknown settlement before final timing", async () => {
  const f = fixture(),
    abort = new AbortController();
  let entered!: () => void, release!: () => void;
  let closed = 0;
  const settling = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const deps: AssistantDependencies = {
    ...f.deps,
    settle: async (_id, value) => {
      assert.equal(value, null);
      entered();
      await gate;
      return false;
    },
    provider: () => ({
      ...f.deps.provider(),
      prepare: () => ({
        inputLimit: 1,
        outputLimit: 1,
        async *stream() {
          yield { type: "text", text: "partial" };
          await new Promise<void>(() => {});
        },
      }),
    }),
  };
  const response = await assistantHttp(
    request(abort.signal),
    origin,
    deps,
    () => () => {},
    45000,
    f.timing,
    async () => {
      closed++;
    },
  );
  const reader = response.body!.getReader();
  for (;;) {
    const { value } = await reader.read();
    if (new TextDecoder().decode(value).includes("partial")) break;
  }
  abort.abort();
  await settling;
  assert.equal(f.records.length, 0);
  assert.equal(closed, 0);
  release();
  while (!(await reader.read()).done) {}
  assert.equal(f.records.length, 1);
  assert.equal(f.records[0].outcome, "cancelled");
  assert.equal(closed, 1);
});

test("request leases close separate role clients once, including setup and transport failure", async () => {
  const config: AssistantConfig = {
    provider: "openai",
    model: "gpt-6-luna",
    key: "fixture",
    profiles: [actor.profileId],
    scopeKey: Buffer.alloc(32, 1).toString("base64"),
    environment: "fixture",
    authority: randomUUID(),
    policy: randomUUID(),
    workerUrl: "postgresql://unused:unused@127.0.0.1:55322/unused",
  };
  for (const failure of ["none", "worker", "invalid", "denied"] as const) {
    let runtimeEnds = 0,
      workerEnds = 0;
    const runtime = {
      queryClient: {
        end: async () => {
          runtimeEnds++;
        },
      },
      db: {},
    } as unknown as DatabaseConnection;
    const worker = {
      end: async () => {
        workerEnds++;
      },
    } as unknown as postgres.Sql;
    const create = () =>
      createAssistantRequest(config, {
        available: () => true,
        runtime: () => runtime,
        budget: () => {
          if (failure === "worker")
            throw Error("private fixture setup failure");
          return worker;
        },
      });
    if (failure === "worker") {
      await assert.rejects(create());
      assert.equal(runtimeEnds, 1);
      assert.equal(workerEnds, 0);
      continue;
    }
    const lease = await create(),
      f = fixture();
    if (failure === "denied")
      f.deps = {
        ...f.deps,
        authorize: async () => {
          throw new AssistantError("denied");
        },
      };
    const r = request();
    if (failure === "invalid")
      r.headers.set("origin", "https://foreign.example");
    const response = await assistantHttp(
      r,
      origin,
      f.deps,
      () => () => {},
      45000,
      f.timing,
      lease.close,
    );
    await response.text();
    await lease.close();
    assert.equal(
      response.status,
      failure === "none" ? 200 : failure === "invalid" ? 400 : 403,
    );
    assert.equal(runtimeEnds, 1);
    assert.equal(workerEnds, 1);
    assert.equal(f.records.length, 1);
    assert.ok("connections-close" in f.records[0].phases);
  }
});
