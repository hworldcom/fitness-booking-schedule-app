import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import WebSocket, { WebSocketServer } from "ws";
import {
  openAISpeech,
  SPEECH_MODEL,
  speechUsage,
} from "@/server/assistant/providers/openai-speech";
import { speechHttp, speechStatus } from "@/server/assistant/speech-http";
import type { SpeechDependencies } from "@/server/assistant/speech-contracts";
import { AssistantError } from "@/server/assistant/contracts";
import { speechWav } from "@/assistant/speech-output";
import { supportedSpeechTerms } from "@/server/db/assistant/speech-repository";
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
  assert.equal((await GET()).status, 503);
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
      if (++reads === 3) throw new AssistantError("denied");
      return principal;
    },
  });
  assert.equal((await http(request(), g.deps)).status, 403);
  assert.equal(g.charges.length, 1);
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
async function providerFixture(
  response: Record<string, unknown>,
  options: { wait?: boolean; oversize?: boolean; wrongModel?: boolean } = {},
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
    provider: openAISpeech("fixture-secret", (key) => {
      assert.equal(key, "fixture-secret");
      return new WebSocket(`ws://127.0.0.1:${address.port}`);
    }),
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
      assert.equal(result.usage?.audioTokens, 100);
      assert.equal(f.sends, 1);
    } finally {
      await f.close();
    }
  }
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
