import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { encodeVoiceWav } from "@/assistant/voice-audio";
import { AssistantError } from "@/server/assistant/contracts";
import { voiceHttp, voiceStatus } from "@/server/assistant/voice-http";
import type { VoiceDependencies } from "@/server/assistant/voice-contracts";
import { createSpeechTiming } from "@/server/assistant/speech-timing";
import { openAITranscription } from "@/server/assistant/providers/openai-transcription";
import { supportedAudioTerms } from "@/server/db/assistant/audio-repository";
import { GET, POST } from "@/app/api/assistant/voice/route";

const scope = "a".repeat(64),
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
const wav = () => encodeVoiceWav([new Float32Array(16000)], 16000);
const request = (
  bytes = wav(),
  extra: Record<string, string> = {},
  signal?: AbortSignal,
) =>
  new Request(origin + "/api/assistant/voice", {
    method: "POST",
    headers: {
      origin,
      "content-type": "audio/wav",
      "x-assistant-scope": scope,
      "x-assistant-request": randomUUID(),
      ...extra,
    },
    body: Uint8Array.from(bytes).buffer,
    signal,
  });
function fixture(patch: Partial<VoiceDependencies> = {}) {
  const events: string[] = [],
    charges: unknown[] = [];
  let released = 0;
  const deps: VoiceDependencies = {
    authorize: async () => {
      events.push("authorize");
      return principal;
    },
    revalidate: (p) => deps.authorize(p.scope),
    ready: async () => {
      events.push("ready");
      return "ready";
    },
    operation: (_p, id) => id,
    reserve: async (_p, _op, digest, duration) => {
      events.push("reserve");
      assert.match(digest, /^[a-f0-9]{64}$/);
      assert.equal(duration, 1000);
      return "admitted";
    },
    transcribe: async (bytes, signal) => {
      assert.equal(signal.aborted, false);
      assert.ok(bytes.length);
      events.push("transcribe");
      return {
        text: "Show my working hours",
        usage: { reference: "req_fixture", seconds: 1 },
      };
    },
    settle: async (_op, usage) => {
      events.push("settle");
      charges.push(usage);
      return usage ? "settled" : "unknown";
    },
    ...patch,
  };
  return {
    deps,
    events,
    charges,
    run: (req = request()) =>
      voiceHttp(req, origin, deps, () => () => {
        released++;
      }),
    get released() {
      return released;
    },
  };
}
test("audio admission precedes one provider send, has no domain action, and returns only a scoped editable transcript", async () => {
  const f = fixture(),
    req = request(),
    id = req.headers.get("x-assistant-request");
  const r = await f.run(req);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), {
    state: "ready",
    scope,
    requestId: id,
    text: "Show my working hours",
  });
  assert.match(r.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(f.events, [
    "authorize",
    "ready",
    "reserve",
    "transcribe",
    "settle",
    "authorize",
  ]);
  assert.equal(f.released, 1);
  assert.equal(f.charges.length, 1);
  const status = await voiceStatus(f.deps);
  assert.deepEqual(await status.json(), { state: "ready", scope });
});

test("transcription timings separate authority/provider/accounting without private audio or text", async () => {
  const f = fixture(),
    reports: unknown[] = [];
  let clock = 0;
  const timing = createSpeechTiming("transcription", {
    now: () => clock,
    report: (value) => reports.push(value),
  });
  const deps: VoiceDependencies = {
    ...f.deps,
    authorize: async (s) => {
      clock += 7;
      return f.deps.authorize(s);
    },
    revalidate: async (p) => {
      clock += 7;
      return f.deps.revalidate(p);
    },
    ready: async (p) => {
      clock += 11;
      return f.deps.ready(p);
    },
    reserve: async (...args) => {
      clock += 13;
      return f.deps.reserve(...args);
    },
    transcribe: async (...args) => {
      clock += 19;
      return f.deps.transcribe(...args);
    },
    settle: async (...args) => {
      clock += 17;
      return f.deps.settle(...args);
    },
  };
  const r = await voiceHttp(
    request(),
    origin,
    deps,
    () => () => {},
    30000,
    timing,
  );
  assert.equal(r.status, 200);
  assert.deepEqual(reports, [
    {
      kind: "transcription",
      outcome: "ready",
      totalMs: 74,
      phases: {
        authorize: 7,
        body: 0,
        readiness: 11,
        admission: 13,
        transcription: 19,
        settlement: 17,
        "authorize-before-transcript": 7,
      },
    },
  ]);
  for (const value of [
    scope,
    principal.actor.authUserId,
    "Show my working hours",
    "req_fixture",
  ])
    assert.equal(JSON.stringify(reports).includes(value), false);
  assert.equal(f.charges.length, 1);
});
test("origin/header/format/length/capability and admission failures cannot send audio to a provider", async () => {
  for (const req of [
    request(wav(), { origin: "https://foreign.example" }),
    request(wav(), { "content-type": "application/json" }),
    request(wav(), { "x-assistant-scope": "forged" }),
    request(wav(), { "x-assistant-request": "forged" }),
    request(new Uint8Array(50)),
    request(wav(), { "content-length": "100000000" }),
  ]) {
    const f = fixture();
    assert.equal((await f.run(req)).status, 400);
    assert.ok(!f.events.includes("reserve"));
    assert.ok(!f.events.includes("transcribe"));
  }
  for (const [patch, status] of [
    [
      {
        authorize: async () => {
          throw new AssistantError("denied");
        },
      },
      403,
    ],
    [{ authorize: async () => ({ ...principal, scope: "b".repeat(64) }) }, 403],
    [{ ready: async () => "exhausted" }, 429],
    [{ ready: async () => "unavailable" }, 503],
    [{ reserve: async () => "recovered" }, 409],
    [{ reserve: async () => "limit" }, 429],
    [{ reserve: async () => "unavailable" }, 503],
  ] as [Partial<VoiceDependencies>, number][]) {
    const f = fixture(patch);
    assert.equal((await f.run()).status, status);
    assert.ok(!f.events.includes("transcribe"));
    assert.equal(f.charges.length, 0);
  }
});
test("lost usage retains the full hold; network failure and overrun never cause a retry", async () => {
  const missing = fixture({
    transcribe: async () => ({ text: "Show locations", usage: null }),
  });
  assert.equal((await missing.run()).status, 200);
  assert.deepEqual(missing.charges, [null]);
  let sends = 0;
  const unknown = fixture({
    transcribe: async () => {
      sends++;
      throw new AssistantError("unavailable");
    },
  });
  assert.equal((await unknown.run()).status, 503);
  assert.equal(sends, 1);
  assert.deepEqual(unknown.charges, [null]);
  const overrun = fixture({
    transcribe: async () => ({
      text: "Show locations",
      usage: { reference: "req_overrun", seconds: 61 },
    }),
  });
  assert.equal((await overrun.run()).status, 503);
  assert.equal((overrun.charges[0] as { seconds: number }).seconds, 61);
});
test("cancel during admission sends nothing; revoked access after transcription still accounts charge but withholds private output", async () => {
  let admit!: () => void;
  const arrived = new Promise<void>((resolve) => {
    admit = resolve;
  });
  let resolveAdmission!: (state: "admitted") => void;
  const controller = new AbortController();
  const f = fixture({
    reserve: async () => {
      admit();
      return new Promise((resolve) => {
        resolveAdmission = resolve;
      });
    },
  });
  const result = f.run(request(wav(), {}, controller.signal));
  await arrived;
  controller.abort();
  resolveAdmission("admitted");
  assert.equal((await result).status, 409);
  assert.ok(!f.events.includes("transcribe"));
  assert.deepEqual(f.charges, [null]);
  let reads = 0;
  const revoked = fixture({
    authorize: async () => {
      if (++reads === 2) throw new AssistantError("denied");
      return principal;
    },
  });
  const response = await revoked.run();
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { state: "denied" });
  assert.equal(revoked.charges.length, 1);
});
test("transcript bounds are enforced independently of provider adapters", async () => {
  for (const text of ["", " ", "x".repeat(4001), "bad\u0000text"]) {
    const f = fixture({ transcribe: async () => ({ text, usage: null }) });
    const r = await f.run();
    assert.equal(r.status, 400);
    assert.equal(f.charges.length, 1);
  }
});
test("OpenAI audio transport is fixed, bounded, transient and never retried; unknown duration is not free usage", async () => {
  let calls = 0;
  const transcribe = openAITranscription(
    "fixture-key-not-real",
    async (input, init) => {
      calls++;
      assert.equal(input, "https://api.openai.com/v1/audio/transcriptions");
      assert.equal(init?.redirect, "error");
      assert.equal(init?.cache, "no-store");
      const form = init?.body as FormData;
      assert.equal(form.get("model"), "gpt-transcribe");
      assert.deepEqual([...form.keys()], ["model", "file"]);
      assert.equal((form.get("file") as File).name, "recording.wav");
      return Response.json(
        { text: "Show my hours", usage: { type: "duration", seconds: 1.25 } },
        { headers: { "x-request-id": "req_audio_fixture" } },
      );
    },
  );
  assert.deepEqual(await transcribe(wav(), new AbortController().signal), {
    text: "Show my hours",
    usage: {
      reference: createHash("sha256").update("req_audio_fixture").digest("hex"),
      seconds: 1.25,
    },
  });
  assert.equal(calls, 1);
  const noUsage = openAITranscription("fixture", async () =>
    Response.json({ text: "Show my hours" }),
  );
  assert.equal(
    (await noUsage(wav(), new AbortController().signal)).usage,
    null,
  );
  for (const response of [
    Response.json({ text: "x".repeat(4001) }),
    new Response("x".repeat(32769), {
      headers: { "content-type": "application/json" },
    }),
    new Response("secret-key-provider-body", { status: 429 }),
  ]) {
    let attempts = 0;
    const adapter = openAITranscription("fixture", async () => {
      attempts++;
      return response;
    });
    await assert.rejects(adapter(wav(), new AbortController().signal));
    assert.equal(attempts, 1);
  }
});
test("audio cost terms and disabled routes do not reuse a text policy or enable themselves", async () => {
  const valid = {
    provider: "openai",
    model: "gpt-transcribe",
    tier: "standard",
    currency: "USD",
    features: "transcription-duration",
    pricePerMinute: "0.0045",
  };
  assert.equal(supportedAudioTerms(valid), true);
  for (const patch of [
    { features: "text-tokens" },
    { model: "gpt-4o-mini-transcribe" },
    { pricePerMinute: "0" },
    { pricePerMinute: "NaN" },
    { provider: "other" },
    { currency: "EUR" },
  ])
    assert.equal(supportedAudioTerms({ ...valid, ...patch }), false);
  const old = process.env.MOVX_ASSISTANT_VOICE_ENABLED;
  delete process.env.MOVX_ASSISTANT_VOICE_ENABLED;
  try {
    assert.equal(
      (await GET(new Request(origin + "/api/assistant/voice"))).status,
      503,
    );
    assert.equal((await POST(request())).status, 503);
  } finally {
    if (old !== undefined) process.env.MOVX_ASSISTANT_VOICE_ENABLED = old;
  }
});

test("insufficient shared audio allowance returns budget without provider work or resetting holds", async () => {
  const f = fixture({ reserve: async () => "limit" });
  const result = await f.run();
  assert.equal(result.status, 429);
  assert.deepEqual(await result.json(), { state: "budget" });
  assert.ok(!f.events.includes("transcribe"));
  assert.equal(f.charges.length, 0);
});
