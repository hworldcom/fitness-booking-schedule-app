import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import WebSocket, { WebSocketServer } from "ws";
import type postgres from "postgres";
import type { SpeechConfig } from "@/server/assistant/speech-config";
import {
  openAISpeech,
  SPEECH_MODEL,
  speechUsage,
} from "@/server/assistant/providers/openai-speech";
import { createSpeechTiming } from "@/server/assistant/speech-timing";
import { speechHttp, speechStatus } from "@/server/assistant/speech-http";
import {
  SpeechSynthesisError,
  type SpeechDependencies,
} from "@/server/assistant/speech-contracts";
import { AssistantError } from "@/server/assistant/contracts";
import { speechWav } from "@/assistant/speech-output";
import {
  supportedSpeechTerms,
  reserveSpeechBudget,
} from "@/server/db/assistant/speech-repository";
import { GET, POST } from "@/app/api/assistant/speech/route";
const text = "On Tuesday, you're available from five p.m. to seven p.m.",
  scope = "a".repeat(64),
  origin = "http://localhost:3217";
const principal = {
  scope,
  actor: {
    authUserId: randomUUID(),
    profileId: randomUUID(),
    runId: randomUUID(),
    runRole: "member" as const,
  },
};
const final = (patch: Record<string, unknown> = {}) => ({
  id: "resp_fixture_1",
  status: "completed",
  output: [
    {
      type: "message",
      role: "assistant",
      content: [{ type: "output_audio", transcript: text }],
    },
  ],
  usage: {
    input_tokens: 100,
    output_tokens: 120,
    total_tokens: 220,
    input_token_details: {
      text_tokens: 100,
      audio_tokens: 0,
      image_tokens: 0,
      cached_tokens: 0,
    },
    output_token_details: { text_tokens: 20, audio_tokens: 100 },
  },
  ...patch,
});
function fixture(patch: Partial<SpeechDependencies> = {}) {
  const events: string[] = [],
    charges: unknown[] = [];
  const deps: SpeechDependencies = {
    authorize: async () => {
      events.push("authorize");
      return principal;
    },
    revalidate: async (p) => deps.authorize(p.scope),
    ready: async () => "ready",
    operation: (_p, id) => id,
    reserve: async () => {
      events.push("reserve");
      return "admitted";
    },
    settle: async (_op, u) => {
      events.push("settle");
      charges.push(u);
      return u ? "settled" : "unknown";
    },
    synthesize: async (value, signal) => {
      assert.equal(value, text);
      assert.equal(signal.aborted, false);
      events.push("synthesize");
      return {
        audio: speechWav(new Uint8Array(100)),
        usage: {
          reference: "req_fixture",
          inputTokens: 100,
          textTokens: 20,
          audioTokens: 100,
        },
      };
    },
    ...patch,
  };
  return { deps, events, charges };
}
const request = (
  body: unknown = { text },
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) =>
  new Request(origin + "/api/assistant/speech", {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      "x-assistant-scope": scope,
      "x-assistant-request": randomUUID(),
      ...headers,
    },
    body: JSON.stringify(body),
    signal,
  });
const http = (req: Request, deps: SpeechDependencies) =>
  speechHttp(req, origin, deps, () => () => {});
test("speech is disabled by default and strict live terms never accept transcription or legacy TTS", async () => {
  assert.equal(
    (await GET(new Request(origin + "/api/assistant/speech"))).status,
    503,
  );
  assert.equal((await POST(request())).status, 503);
  const terms = {
    provider: "openai",
    model: SPEECH_MODEL,
    tier: "standard",
    currency: "USD",
    features: "speech-tokens",
    inputPerMillion: "0.6",
    textOutputPerMillion: "2.4",
    audioOutputPerMillion: "20",
  };
  assert.equal(supportedSpeechTerms(terms), true);
  for (const patch of [
    { model: "gpt-4o-mini-tts" },
    { features: "transcription-duration" },
    { inputPerMillion: "0.59" },
    { textOutputPerMillion: "2" },
    { audioOutputPerMillion: "19" },
    { currency: "EUR" },
  ])
    assert.equal(supportedSpeechTerms({ ...terms, ...patch }), false);
  const f = fixture();
  assert.equal((await speechStatus(f.deps)).status, 200);
  assert.deepEqual(f.events, ["authorize"]);
});
test("speech rejects origin, payload, scope and access before admission", async () => {
  for (const [body, headers] of [
    [{ text }, { origin: "https://foreign.test" }],
    [{ text }, { "x-assistant-scope": "invalid" }],
    [{ text: "x".repeat(2049) }, {}],
    [{ text, tools: [] }, {}],
    [{ text: "\u0000" }, {}],
  ] as const) {
    const f = fixture();
    assert.equal((await http(request(body, headers), f.deps)).status, 400);
    assert.ok(!f.events.includes("reserve"));
  }
  for (const state of ["denied", "unavailable", "exhausted"] as const) {
    const f = fixture(
      state === "denied"
        ? {
            authorize: async () => {
              throw new AssistantError("denied");
            },
          }
        : { ready: async () => state },
    );
    assert.equal(
      (await http(request(), f.deps)).status,
      state === "denied" ? 403 : state === "exhausted" ? 429 : 503,
    );
    assert.ok(!f.events.includes("synthesize"));
  }
});
test("speech reserves before I/O, settles and rechecks access before returning private audio", async () => {
  const f = fixture(),
    r = await http(request(), f.deps);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "audio/wav");
  assert.match(r.headers.get("cache-control")!, /no-store/);
  assert.equal((await r.arrayBuffer()).byteLength, 144);
  assert.deepEqual(f.events, [
    "authorize",
    "reserve",
    "synthesize",
    "settle",
    "authorize",
  ]);
  for (const result of ["recovered", "limit", "unavailable"] as const) {
    const g = fixture({ reserve: async () => result });
    assert.equal(
      (await http(request(), g.deps)).status,
      result === "recovered" ? 409 : result === "limit" ? 429 : 503,
    );
    assert.ok(!g.events.includes("synthesize"));
  }
  let reads = 0;
  const g = fixture({
    authorize: async () => {
      if (++reads === 2) throw new AssistantError("denied");
      return principal;
    },
  });
  assert.equal((await http(request(), g.deps)).status, 403);
  assert.equal(g.charges.length, 1);
});
test("speech leaves time for a bounded provider response after setup, and post-checks still gate audio", async (t) => {
  // Scale deadlines, not the operation sequence: setup + generation exceeds
  // the former whole-request 30s while generation remains inside its own 30s.
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => timeout(ms / 100));
  const f = fixture({
    ready: async () => {
      await new Promise((r) => setTimeout(r, 120));
      return "ready";
    },
    synthesize: async () => {
      await new Promise((r) => setTimeout(r, 230));
      return {
        audio: speechWav(new Uint8Array(100)),
        usage: {
          reference: "slow",
          inputTokens: 1,
          textTokens: 1,
          audioTokens: 1,
        },
      };
    },
  });
  const response = await http(request(), f.deps);
  assert.equal(response.status, 200);
  assert.equal(f.charges.length, 1);
  assert.equal(f.events.at(-1), "authorize");
});
test("speech failures expose only fixed stages and rejection categories while retaining accounting", async (t) => {
  const diagnostics: unknown[][] = [];
  t.mock.method(console, "warn", (...values: unknown[]) =>
    diagnostics.push(values),
  );
  for (const rejection of [
    "transcript",
    "incomplete",
    "private provider text",
  ] as const) {
    const f = fixture({
      synthesize: async () => ({
        audio: null,
        usage: {
          reference: "fixture",
          inputTokens: 1,
          textTokens: 1,
          audioTokens: 1,
        },
        rejection: rejection as "transcript",
      }),
    });
    const response = await http(request(), f.deps),
      body = await response.json();
    assert.equal(response.status, 503);
    assert.deepEqual(body, {
      state: "unavailable",
      stage: "settlement",
      ...(rejection === "private provider text" ? {} : { rejection }),
    });
    assert.equal(f.charges.length, 1);
    assert.ok(!JSON.stringify(body).includes(text));
    assert.ok(!JSON.stringify(body).includes(scope));
  }
});
test("cancelled or rejected narration keeps accounting and never returns partial speech", async () => {
  const c = new AbortController(),
    f = fixture({
      synthesize: async () => {
        c.abort();
        throw new AssistantError("cancelled");
      },
    });
  assert.equal(
    (await http(request({ text }, {}, c.signal), f.deps)).status,
    409,
  );
  assert.deepEqual(f.charges, [null]);
  const g = fixture({
    synthesize: async () => ({
      audio: null,
      usage: {
        reference: "req_mismatch",
        inputTokens: 100,
        textTokens: 1,
        audioTokens: 100,
      },
    }),
  });
  assert.equal((await http(request(), g.deps)).status, 503);
  assert.equal(g.charges.length, 1);
});
test("provider failure diagnostics preserve unknown accounting and never expose raw errors", async (t) => {
  const diagnostics: unknown[][] = [];
  t.mock.method(console, "warn", (...values: unknown[]) =>
    diagnostics.push(values),
  );
  for (const error of [
    new SpeechSynthesisError("unsupported_parameter"),
    new Error("private provider content"),
  ]) {
    const f = fixture({
      synthesize: async () => {
        throw error;
      },
    });
    const response = await http(request(), f.deps),
      body = await response.json();
    assert.equal(response.status, 503);
    assert.deepEqual(body, {
      state: "unavailable",
      stage: "generation",
      ...(error instanceof SpeechSynthesisError
        ? { rejection: "unsupported_parameter" }
        : {}),
    });
    assert.deepEqual(f.charges, [null]);
  }
  assert.equal(diagnostics.length, 2);
  assert.ok(!JSON.stringify(diagnostics).includes("private provider content"));
  assert.ok(!JSON.stringify(diagnostics).includes(text));
  assert.ok(!JSON.stringify(diagnostics).includes(scope));
});
async function providerFixture(
  response: Record<string, unknown>,
  options: {
    wait?: boolean;
    oversize?: boolean;
    wrongModel?: boolean;
    providerError?: { code: unknown; message: string };
    observe?: (event: string) => void;
  } = {},
) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  let sends = 0;
  server.on("connection", (ws) => {
    ws.send(
      JSON.stringify({
        type: "session.created",
        session: { model: options.wrongModel ? "wrong-model" : SPEECH_MODEL },
      }),
    );
    ws.on("message", (bytes) => {
      const event = JSON.parse(bytes.toString());
      if (event.type === "session.update") {
        assert.equal(event.session.max_output_tokens, 2048);
        assert.deepEqual(event.session.tools, []);
        assert.equal(event.session.audio.input.turn_detection, null);
        ws.send(JSON.stringify({ type: "session.updated" }));
      }
      if (event.type === "response.create") {
        sends++;
        assert.equal(event.response.conversation, "none");
        assert.equal(event.response.tool_choice, "none");
        assert.equal(event.response.input[0].content[0].text, text);
        assert.equal(event.response.max_output_tokens, 2048);
        ws.send(
          JSON.stringify({
            type: "response.created",
            response: { id: "resp_fixture_1" },
          }),
        );
        if (options.providerError) {
          ws.send(
            JSON.stringify({ type: "error", error: options.providerError }),
          );
          return;
        }
        if (options.wait) return;
        ws.send(
          JSON.stringify({
            type: "response.output_audio.delta",
            response_id: "resp_fixture_1",
            output_index: 0,
            content_index: 0,
            delta: Buffer.alloc(options.oversize ? 2160002 : 100).toString(
              "base64",
            ),
          }),
        );
        ws.send(JSON.stringify({ type: "response.done", response }));
      }
    });
  });
  return {
    provider: openAISpeech(
      "fixture-secret",
      (key) => {
        assert.equal(key, "fixture-secret");
        return new WebSocket(`ws://127.0.0.1:${address.port}`);
      },
      options.observe,
    ),
    get sends() {
      return sends;
    },
    close: async () => {
      for (const client of server.clients) client.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
test("Realtime speech performs one bounded tool-free response and accepts only matching final narration", async () => {
  for (const patch of [
    {},
    { status: "incomplete" },
    {
      output: [
        {
          type: "message",
          role: "assistant",
          content: [
            { type: "output_audio", transcript: "Your change is saved." },
          ],
        },
      ],
    },
    { output: [{ type: "function_call", name: "change_hours" }] },
  ]) {
    const f = await providerFixture(final(patch));
    try {
      const result = await f.provider(text, new AbortController().signal);
      assert.equal(!!result.audio, Object.keys(patch).length === 0);
      assert.equal(
        result.rejection,
        Object.keys(patch).length === 0
          ? undefined
          : patch.status
            ? "incomplete"
            : "transcript",
      );
      assert.equal(result.usage?.audioTokens, 100);
      assert.equal(f.sends, 1);
    } finally {
      await f.close();
    }
  }
});

test("speech provider milestones are fixed and observer failure cannot affect validated audio", async () => {
  for (const fail of [false, true]) {
    const events: string[] = [];
    const f = await providerFixture(final(), {
      observe: (event) => {
        events.push(event);
        if (fail) throw Error("private telemetry failure");
      },
    });
    try {
      const result = await f.provider(text, new AbortController().signal);
      assert.ok(result.audio);
      assert.ok(result.usage);
      assert.equal(f.sends, 1);
      assert.deepEqual(events, [
        "connect-start",
        "socket-open",
        "session-ready",
        "first-audio",
        "response-done",
      ]);
    } finally {
      await f.close();
    }
  }
  let clock = 100;
  const timing = createSpeechTiming("synthesis", {
    now: () => clock,
    report() {},
  });
  timing.providerEvent("connect-start");
  clock += 5;
  timing.providerEvent("socket-open");
  clock += 10;
  timing.providerEvent("first-audio");
  clock += 20;
  timing.providerEvent("first-audio");
  timing.providerEvent("response-done");
  assert.deepEqual(timing.snapshot().providerMilestones, {
    "connect-start": 0,
    "socket-open": 5,
    "first-audio": 15,
    "response-done": 35,
  });
});

test("synthesis admission rejects unsupported terms without preliminary terms read, reservation or generation", async () => {
  let termsReads = 0,
    begins = 0;
  const worker = Object.assign(
    async (strings: TemplateStringsArray) => {
      const query = strings.join("?");
      if (query.includes("pg_catalog.pg_roles"))
        return [{ unsafe: false, worker: true }];
      if (query.includes("ai_speech_policy_terms")) {
        termsReads++;
        return [{ value: {} }];
      }
      throw Error("Unexpected fixture query");
    },
    {
      begin: async () => {
        begins++;
      },
      end: async () => {},
    },
  ) as unknown as postgres.Sql;
  const config: SpeechConfig = {
    policy: randomUUID(),
    assistant: {
      provider: "openai",
      model: "gpt-6-luna",
      key: "fixture",
      profiles: [principal.actor.profileId],
      scopeKey: Buffer.alloc(32, 1).toString("base64"),
      environment: "fixture",
      authority: randomUUID(),
      policy: randomUUID(),
      workerUrl: "postgresql://unused:unused@127.0.0.1:55322/unused",
    },
  };
  const f = fixture({
    ready: async () => "ready",
    reserve: (p, op, digest) =>
      reserveSpeechBudget(config, p, op, digest, worker),
  });
  assert.equal((await http(request(), f.deps)).status, 503);
  assert.equal(termsReads, 1);
  assert.equal(begins, 0);
  assert.equal(f.events.includes("synthesize"), false);
  assert.equal(f.charges.length, 0);
});
test("Realtime usage rejects missing/mixed modalities, verifies totals and preserves over-bound usage for suspension", () => {
  const f = final();
  assert.equal(speechUsage(f)?.inputTokens, 100);
  for (const usage of [
    null,
    {},
    { ...f.usage, input_tokens: 99 },
    { ...f.usage, input_token_details: { text_tokens: 99, audio_tokens: 1 } },
    { ...f.usage, output_token_details: { text_tokens: 20, audio_tokens: -1 } },
  ])
    assert.equal(speechUsage({ ...f, usage }), null);
  const usage = {
    ...f.usage,
    input_tokens: 9000,
    total_tokens: 9120,
    input_token_details: { text_tokens: 9000, audio_tokens: 0 },
  };
  assert.equal(speechUsage({ ...f, usage })?.inputTokens, 9000);
});
test("Realtime cancel/oversize/model mismatch closes the single connection without a retry", async () => {
  for (const options of [
    { oversize: true },
    { wrongModel: true },
    { wait: true },
  ]) {
    const f = await providerFixture(final(), options);
    try {
      const c = new AbortController();
      if (options.wait) setTimeout(() => c.abort(), 30);
      await assert.rejects(f.provider(text, c.signal));
      assert.ok(f.sends <= 1);
    } finally {
      await f.close();
    }
  }
});

test("provider refuses with a fixed code without leaking raw packets or retrying", async () => {
  for (const code of ["unsupported_parameter", "private packet code"]) {
    const f = await providerFixture(final(), {
      providerError: { code, message: "private packet message" },
    });
    try {
      await assert.rejects(
        f.provider(text, new AbortController().signal),
        (error) => {
          assert.ok(error instanceof SpeechSynthesisError);
          assert.equal(
            error.reason,
            code === "unsupported_parameter" ? code : "provider",
          );
          assert.ok(!JSON.stringify(error).includes("private packet"));
          return true;
        },
      );
      assert.equal(f.sends, 1);
    } finally {
      await f.close();
    }
  }
});

test("speech timings attribute actual phases without changing audio, charging or authorization", async () => {
  let clock = 0,
    releases = 0;
  const reports: unknown[] = [];
  const timing = createSpeechTiming("synthesis", {
    now: () => clock,
    report: (value) => reports.push(value),
  });
  const f = fixture(),
    original = f.deps;
  const deps: SpeechDependencies = {
    ...original,
    authorize: async (scope) => {
      clock += 7;
      return original.authorize(scope);
    },
    revalidate: async (p) => {
      clock += 7;
      return original.revalidate(p);
    },
    ready: async (p) => {
      clock += 11;
      return original.ready(p);
    },
    reserve: async (...args) => {
      clock += 13;
      return original.reserve(...args);
    },
    synthesize: async (...args) => {
      clock += 19;
      return original.synthesize(...args);
    },
    settle: async (...args) => {
      clock += 17;
      return original.settle(...args);
    },
  };
  const response = await speechHttp(
    request(),
    origin,
    deps,
    () => () => {
      releases++;
    },
    60000,
    timing,
  );
  assert.equal(response.status, 200);
  assert.equal((await response.arrayBuffer()).byteLength, 144);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(response.headers.get("server-timing")!, /generation;dur=19/);
  assert.deepEqual(reports, [
    {
      kind: "synthesis",
      outcome: "ready",
      totalMs: 74,
      phases: {
        authorize: 7,
        readiness: 11,
        body: 0,
        admission: 13,
        generation: 19,
        settlement: 17,
        "authorize-before-playback": 7,
      },
    },
  ]);
  assert.equal(releases, 1);
  assert.equal(f.charges.length, 1);
  assert.deepEqual(f.events, [
    "authorize",
    "reserve",
    "synthesize",
    "settle",
    "authorize",
  ]);
  timing.report("private unexpected content");
  assert.equal(reports.length, 1);
  for (const privateValue of [text, scope, principal.actor.authUserId])
    assert.ok(!JSON.stringify(reports).includes(privateValue));
});

test("failed generation times independent unknown settlement without leaking errors or altering recovery", async () => {
  let clock = 0;
  const reports: unknown[] = [];
  const timing = createSpeechTiming("synthesis", {
    now: () => clock,
    report: (value) => reports.push(value),
  });
  const f = fixture({
    synthesize: async () => {
      clock += 23;
      throw Error("private provider message");
    },
    settle: async (_id, usage) => {
      assert.equal(usage, null);
      clock += 5;
      return "unknown";
    },
  });
  const response = await speechHttp(
    request(),
    origin,
    f.deps,
    () => () => {},
    60000,
    timing,
  );
  assert.equal(response.status, 503);
  assert.deepEqual(reports, [
    {
      kind: "synthesis",
      outcome: "unavailable",
      totalMs: 28,
      phases: {
        authorize: 0,
        readiness: 0,
        body: 0,
        admission: 0,
        generation: 23,
        "settlement-recovery": 5,
      },
    },
  ]);
  assert.match(
    response.headers.get("server-timing")!,
    /settlement-recovery;dur=5/,
  );
  assert.ok(!JSON.stringify(reports).includes("private provider message"));
});

test("timing telemetry failure cannot turn verified speech into a failed response", async () => {
  const f = fixture(),
    timing = createSpeechTiming("synthesis", {
      now: () => 1,
      report: () => {
        throw Error("telemetry offline");
      },
    });
  const response = await speechHttp(
    request(),
    origin,
    f.deps,
    () => () => {},
    60000,
    timing,
  );
  assert.equal(response.status, 200);
  assert.equal(f.charges.length, 1);
});

test("insufficient shared speech allowance returns budget before synthesis and leaves accounting unchanged", async () => {
  const f = fixture({ reserve: async () => "limit" });
  const result = await http(request(), f.deps);
  assert.equal(result.status, 429);
  assert.deepEqual(await result.json(), { state: "budget" });
  assert.ok(!f.events.includes("synthesize"));
  assert.equal(f.charges.length, 0);
});
