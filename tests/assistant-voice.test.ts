import assert from "node:assert/strict";
import test from "node:test";
import { createDeviceSpeech } from "@/assistant/client/device-speech";
import { spokenAssistantReply } from "@/assistant/spoken-reply";
import { spokenEnglish, spokenDate } from "@/assistant/spoken-english";
import {
  transcribeBrowserVoice,
  voiceReadiness,
} from "@/assistant/client/voice-transport";
import {
  encodeVoiceWav,
  parseVoiceWav,
  VOICE_MAX_WAV_BYTES,
} from "@/assistant/voice-audio";
import {
  createAssistantVoice,
  VoiceError,
  type VoiceCapture,
  type VoiceInput,
} from "@/assistant/client/voice-controller";

const scope = "a".repeat(64);
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const audio = () => encodeVoiceWav([new Float32Array(16000)], 16000);

test("canonical voice audio has server-derived duration, deterministic mono samples and bounded padding", () => {
  const wav = encodeVoiceWav(
    [new Float32Array(48000).fill(1), new Float32Array(48000).fill(-1)],
    48000,
  );
  assert.deepEqual(parseVoiceWav(wav), {
    samples: 16000,
    durationMillis: 1000,
  });
  const pcm = new DataView(wav.buffer);
  for (let i = 44; i < wav.length; i += 2)
    assert.equal(pcm.getInt16(i, true), 0);
  const clipped = encodeVoiceWav([new Float32Array(1600).fill(5)], 16000);
  assert.equal(new DataView(clipped.buffer).getInt16(44, true), 32767);
  assert.equal(
    encodeVoiceWav([new Float32Array(16000 * 31)], 16000).byteLength,
    VOICE_MAX_WAV_BYTES,
  );
  const offset = new Uint8Array(wav.length + 10);
  offset.set(wav, 5);
  assert.deepEqual(
    parseVoiceWav(offset.subarray(5, 5 + wav.length)),
    parseVoiceWav(wav),
  );
  for (const seconds of [0.1, 0.25, 3, 30]) {
    const bytes = encodeVoiceWav([new Float32Array(16000 * seconds)], 16000);
    assert.equal(parseVoiceWav(bytes)?.durationMillis, seconds * 1000);
  }
});
test("spoofed/compressed/oversized/truncated voice files and invalid sample buffers are rejected", () => {
  const valid = audio();
  for (const index of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
    const bytes = valid.slice();
    bytes[index] ^= 1;
    assert.equal(parseVoiceWav(bytes), null, String(index));
  }
  for (const bytes of [
    new Uint8Array(),
    new Uint8Array(44),
    valid.subarray(0, valid.length - 1),
    new Uint8Array(VOICE_MAX_WAV_BYTES + 1),
  ])
    assert.equal(parseVoiceWav(bytes), null);
  for (const channels of [
    [],
    [new Float32Array(1)],
    [new Float32Array(16000 * 32)],
    [new Float32Array(1600), new Float32Array(1601)],
    [new Float32Array(1600).fill(NaN)],
    [new Float32Array(1600).fill(Infinity)],
  ])
    assert.throws(() => encodeVoiceWav(channels, 16000));
  assert.throws(() => encodeVoiceWav([new Float32Array(16000)], 0));
});
test("recording transcribes only on Stop, transcript is editable, and only explicit acceptance hands text out", async () => {
  let starts = 0,
    transcriptions = 0,
    finishes = 0,
    cancellations = 0;
  const voice = createAssistantVoice({
    capture: async () => {
      starts++;
      return {
        finish: async () => {
          finishes++;
          return audio();
        },
        cancel: () => {
          cancellations++;
        },
      };
    },
    transcribe: async (bytes, actorScope, id, signal) => {
      transcriptions++;
      assert.ok(parseVoiceWav(bytes));
      assert.equal(actorScope, scope);
      assert.equal(id, "test-utterance");
      assert.equal(signal.aborted, false);
      return "Tuesday from two until six";
    },
    uuid: () => "test-utterance",
  });
  await voice.start(scope);
  await voice.start(scope);
  assert.equal(starts, 1);
  assert.equal(transcriptions, 0);
  assert.equal(voice.snapshot().phase, "listening");
  assert.equal(voice.takeTranscript(scope), null);
  await voice.finish();
  await voice.finish();
  assert.equal(finishes, 1);
  assert.equal(transcriptions, 1);
  assert.equal(cancellations, 1);
  assert.equal(voice.snapshot().phase, "review");
  voice.edit("Tuesday from 2pm until 6pm at Studio");
  assert.equal(voice.takeTranscript("b".repeat(64)), null);
  assert.equal(
    voice.takeTranscript(scope),
    "Tuesday from 2pm until 6pm at Studio",
  );
  assert.equal(voice.takeTranscript(scope), null);
  assert.equal(voice.snapshot().phase, "idle");
});
test("cancel during permission or transcription fences late callbacks and releases a late granted microphone", async () => {
  const grant = deferred<VoiceCapture>(),
    transcript = deferred<string>();
  let cancelled = 0,
    sends = 0;
  const voice = createAssistantVoice({
    capture: () => grant.promise,
    transcribe: async () => {
      sends++;
      return transcript.promise;
    },
  });
  const permission = voice.start(scope);
  voice.cancel();
  grant.resolve({
    finish: async () => audio(),
    cancel: () => {
      cancelled++;
    },
  });
  await permission;
  assert.equal(cancelled, 1);
  assert.equal(sends, 0);
  assert.equal(voice.snapshot().phase, "idle");
  await voice.start(scope);
  const finishing = voice.finish();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sends, 1);
  voice.cancel();
  transcript.resolve("private old actor text");
  await finishing;
  assert.deepEqual(voice.snapshot(), {
    phase: "idle",
    scope: "",
    transcript: "",
    notice: "",
  });
});
test("permission/failure/empty/oversized transcripts are truthful and never retry automatically", async () => {
  let sends = 0;
  const denied = createAssistantVoice({
    capture: async () => {
      throw new VoiceError("permission");
    },
    transcribe: async () => {
      sends++;
      return "ignored";
    },
  });
  await denied.start(scope);
  assert.match(denied.snapshot().notice, /denied/);
  assert.equal(sends, 0);
  for (const text of ["", " ", "x".repeat(4001), "街".repeat(4000)]) {
    const voice = createAssistantVoice({
      capture: async () => ({ finish: async () => audio(), cancel() {} }),
      transcribe: async () => {
        sends++;
        return text;
      },
    });
    await voice.start(scope);
    await voice.finish();
    if (text.length === 4000) assert.equal(voice.snapshot().phase, "review");
    else {
      assert.equal(voice.snapshot().phase, "error");
      assert.equal(voice.takeTranscript(scope), null);
    }
  }
  const unknown = createAssistantVoice({
    capture: async () => ({ finish: async () => audio(), cancel() {} }),
    transcribe: async () => {
      sends++;
      throw new VoiceError("unknown");
    },
  });
  await unknown.start(scope);
  await unknown.finish();
  const before = sends;
  await unknown.finish();
  assert.equal(sends, before);
  assert.match(unknown.snapshot().notice, /not.*retried automatically/);
});

test("device playback selects only local English voices and fences old completion callbacks", () => {
  const local = { lang: "en-GB", localService: true, default: false };
  const remote = { lang: "en-US", localService: false, default: true };
  let calls = 0,
    finished = 0,
    cancelled = 0;
  const endings: (() => void)[] = [];
  const speech = createDeviceSpeech({
    voices: () => [
      remote,
      { lang: "de-DE", localService: true, default: true },
      local,
    ],
    cancel: () => {
      cancelled++;
    },
    speak: (_text, voice, done) => {
      assert.equal(voice, local);
      calls++;
      endings.push(done);
    },
  });
  assert.equal(speech.available(), true);
  speech.play(
    "First reply",
    () => {
      finished++;
    },
    () => assert.fail(),
  );
  speech.stop();
  endings[0]();
  assert.equal(finished, 0);
  speech.play(
    "Second reply",
    () => {
      finished++;
    },
    () => assert.fail(),
  );
  endings[1]();
  assert.equal(finished, 1);
  assert.equal(calls, 2);
  assert.ok(cancelled >= 3);
  const remoteOnly = createDeviceSpeech({
    voices: () => [remote],
    speak: () => assert.fail("Remote voice must not be used"),
    cancel() {},
  });
  assert.equal(remoteOnly.available(), false);
  let failed = false;
  assert.equal(
    remoteOnly.play(
      "private text",
      () => assert.fail(),
      () => {
        failed = true;
      },
    ),
    false,
  );
  assert.equal(failed, true);
});
test("spoken results use verified status and complete hours, omitting opaque IDs and proofs", () => {
  const read = spokenAssistantReply({
    role: "assistant",
    text: "I saved everything",
    results: [
      {
        state: "ready",
        data: {
          message: "Weekly hours",
          items: [
            {
              weekday: "Tuesday",
              hours: [
                { location: "Studio", hours: ["09:00–12:00", "14:00–18:00"] },
              ],
            },
          ],
        },
      },
    ],
  });
  assert.match(read, /Here are your working hours/);
  assert.match(
    read,
    /On Tuesday, you're available from nine a\.m\. to noon and from two p\.m\. to six p\.m\. at Studio/,
  );
  assert.doesNotMatch(read, /09:00|14:00|hundred/);
  assert.doesNotMatch(read, /saved everything/);
  const unknown = spokenAssistantReply({
    role: "assistant",
    text: "Saved",
    results: [
      { state: "unknown", operationId: "11111111-1111-4111-8111-111111111111" },
    ],
  });
  assert.match(unknown, /Verify its outcome/);
  assert.doesNotMatch(unknown, /11111111|Saved/);
  assert.match(
    spokenAssistantReply({
      role: "assistant",
      text: "Saved the changes",
      results: [],
    }),
    /No saved app change has been verified/,
  );
  const review = spokenAssistantReply({
    role: "assistant",
    text: "",
    results: [
      {
        state: "needs-input",
        operationId: "11111111-1111-4111-8111-111111111111",
        data: {
          message: "Change venue",
          choices: [
            {
              id: "opaque-id",
              label: "Pilot Annex",
              addressProof: "private-signed-proof",
            },
          ],
        },
      },
    ],
  });
  assert.match(review, /review this change/i);
  assert.match(review, /Pilot Annex/);
  assert.doesNotMatch(review, /opaque-id|private-signed/);
});
test("browser transcription binds scope/request, bounds replies and surfaces denied access for revalidation", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  let calls = 0;
  const transport: typeof fetch = async (_url, init) => {
    calls++;
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("x-assistant-scope"), scope);
    assert.equal(new Headers(init?.headers).get("x-assistant-request"), id);
    return Response.json({
      state: "ready",
      scope,
      requestId: id,
      text: "Show my working hours",
    });
  };
  assert.equal(
    await transcribeBrowserVoice(
      audio(),
      scope,
      id,
      new AbortController().signal,
      transport,
    ),
    "Show my working hours",
  );
  assert.equal(calls, 1);
  for (const value of [
    { state: "ready", scope: "b".repeat(64), requestId: id, text: "private" },
    { state: "ready", scope, requestId: id, text: "x".repeat(4001) },
  ])
    await assert.rejects(
      transcribeBrowserVoice(
        audio(),
        scope,
        id,
        new AbortController().signal,
        async () => Response.json(value),
      ),
    );
  await assert.rejects(
    transcribeBrowserVoice(
      audio(),
      scope,
      id,
      new AbortController().signal,
      async () => Response.json({ state: "denied" }, { status: 403 }),
    ),
    (error) => error instanceof VoiceError && error.code === "denied",
  );
  await assert.rejects(
    voiceReadiness(scope, new AbortController().signal, async () =>
      Response.json({ state: "denied" }, { status: 403 }),
    ),
    (error) => error instanceof VoiceError && error.code === "denied",
  );
});

test("spoken reads distinguish weekly inheritance from a day off and include visible contact/catalog details without private references", () => {
  const value = spokenAssistantReply({
    role: "assistant",
    text: "",
    results: [
      {
        state: "ready",
        data: {
          items: [
            { date: "2026-12-11", mode: "weekly", hours: [] },
            { date: "2026-12-12", mode: "unavailable", hours: [] },
            {
              name: "Strength",
              durationMinutes: 75,
              format: "private",
              bookable: false,
              defaultLocation: "Annex",
            },
          ],
          athlete: {
            id: "123e4567-e89b-42d3-a456-426614174000",
            name: "Fictional Athlete",
            email: "fictional@example.test",
          },
          invitation: { status: "pending", token: "private-invitation-token" },
        },
      },
    ],
  });
  assert.match(value, /follow your recurring weekly hours/);
  assert.match(value, /day off/);
  assert.doesNotMatch(value, /no working hours/);
  assert.match(value, /Default location: Annex/);
  assert.match(value, /Bookings disabled/);
  assert.match(value, /fictional@example.test/);
  assert.match(value, /Invitation status: pending/);
  assert.doesNotMatch(value, /123e4567|private-invitation-token/);
});

test("English readout uses everyday exact clocks, noon/midnight and complete ranges without changing identifiers", () => {
  for (const [input, expected] of [
    ["17:00", "five p.m."],
    ["00:00–24:00", "midnight to midnight at the end of the day"],
    ["09:05–12:00", "nine oh five a.m. to noon"],
    ["00:00–00:15", "midnight to twelve fifteen a.m."],
    ["23:30 - 24:00", "eleven thirty p.m. to midnight"],
    ["5:30 PM until 7:45 PM", "five thirty p.m. to seven forty five p.m."],
    ["12:00 AM to 12:00 PM", "midnight to noon"],
    ["at 17:00.", "at five p.m."],
  ])
    assert.equal(spokenEnglish(input), expected);
  for (const text of [
    "24:30",
    "25:00",
    "17:75",
    "record17:00",
    "2026-12-11T17:00:00Z",
    "fictional17:00@example.test",
    "UTC+02:00",
    "UTC-02:00",
    "test+2026-12-11@example.test",
    "test+17:00@example.test",
  ])
    assert.equal(spokenEnglish(text), text);
  assert.equal(spokenDate("2026-12-11"), "Friday, December eleventh, 2026");
  assert.equal(spokenDate("2026-02-30"), "2026-02-30");
});

test("natural narration preserves weekdays, venues, gaps and uncertainty and never mutates written results", () => {
  const item: Parameters<typeof spokenAssistantReply>[0] = {
    role: "assistant" as const,
    text: "Saved everything",
    results: [
      {
        state: "ready" as const,
        data: {
          message: "Current recurring weekly hours.",
          timezone: "Europe/Berlin",
          items: [
            {
              weekday: "Tuesday",
              hours: [
                { location: "Studio", hours: ["09:00–12:00", "17:00–19:00"] },
                { location: "Annex", hours: ["20:00–21:15"] },
              ],
            },
            { weekday: "Wednesday", hours: [] },
            { date: "2026-12-11", mode: "weekly", hours: [] },
            { date: "2026-12-12", mode: "unavailable", hours: [] },
          ],
        },
      },
    ],
  };
  const before = structuredClone(item),
    text = spokenAssistantReply(item);
  assert.match(
    text,
    /from nine a\.m\. to noon and from five p\.m\. to seven p\.m\. at Studio and from eight p\.m\. to nine fifteen p\.m\. at Annex/,
  );
  assert.match(text, /Wednesday, you have no working hours set/);
  assert.match(
    text,
    /Friday, December eleventh, 2026, you follow your recurring weekly hours/,
  );
  assert.match(text, /Saturday, December twelfth, 2026, you have a day off/);
  assert.match(text, /All times use Berlin time/);
  assert.doesNotMatch(
    text,
    /Saved everything|Current recurring weekly hours|Europe\/Berlin|\d{2}:\d{2}/,
  );
  assert.deepEqual(item, before);
  const unknown = spokenAssistantReply({
    role: "assistant",
    text: "Saved",
    results: [
      { state: "unknown", data: { summary: "Long detail ".repeat(190) } },
    ],
  });
  assert.match(unknown, /Verify its outcome before requesting it again/);
  assert.match(unknown, /More details are shown in chat/);
  assert.ok(unknown.length <= 2048);
  const laterUnknown = spokenAssistantReply({
    role: "assistant",
    text: "",
    results: [
      {
        state: "ready",
        data: { summary: "Long current information ".repeat(100) },
      },
      { state: "unknown" },
    ],
  });
  assert.match(
    laterUnknown,
    /^A submitted change may have completed\. Verify its outcome/,
  );
  assert.match(laterUnknown, /More details are shown in chat/);
  const dedup = spokenAssistantReply({
    role: "assistant",
    text: "",
    results: [
      {
        state: "ready",
        data: { summary: "Starts at 17:00.", message: "Starts at 17:00" },
      },
    ],
  });
  assert.equal(dedup.match(/Starts at/g)?.length, 1);
  for (const state of ["unknown", "needs-input", "conflict"] as const) {
    const pending = spokenAssistantReply({
      role: "assistant",
      text: "Saved",
      results: [
        {
          state,
          data: {
            items: [
              {
                weekday: "Tuesday",
                hours: [{ location: "Studio", hours: ["17:00–19:00"] }],
              },
            ],
          },
        },
      ],
    });
    assert.doesNotMatch(
      pending,
      /you're available|Here are your working hours/,
    );
    assert.match(pending, /five p\.m\. to seven p\.m\./);
  }
});

test("an old capture limit or error cannot stop or upload a later recording", async () => {
  const limits: (() => void)[] = [];
  let sends = 0;
  const voice = createAssistantVoice({
    capture: async (_signal, limit) => {
      limits.push(limit);
      return { finish: async () => audio(), cancel() {} };
    },
    transcribe: async () => {
      sends++;
      return "Show hours";
    },
  });
  await voice.start(scope);
  voice.cancel();
  await voice.start(scope);
  limits[0]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(voice.snapshot().phase, "listening");
  assert.equal(sends, 0);
  limits[1]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sends, 1);
  assert.equal(voice.snapshot().phase, "review");
});

test("microphone feedback is scoped to active capture and preparation never claims an upload", async () => {
  const feedback: ((input: VoiceInput) => void)[] = [];
  const prepared = deferred<Uint8Array>();
  let uploads = 0;
  const voice = createAssistantVoice({
    capture: async (_signal, _limit, input) => {
      feedback.push(input);
      return { finish: () => prepared.promise, cancel() {} };
    },
    transcribe: async () => {
      uploads++;
      return "Show hours";
    },
  });
  await voice.start(scope);
  feedback[0]({ level: 0.5, elapsedMillis: 1200 });
  assert.deepEqual(voice.snapshot().input, { level: 0.5, elapsedMillis: 1200 });
  voice.cancel();
  await voice.start(scope);
  feedback[0]({ level: 1, elapsedMillis: 9000 });
  assert.deepEqual(voice.snapshot().input, { level: null, elapsedMillis: 0 });
  feedback[1]({ level: 0, elapsedMillis: 2000 });
  assert.equal(voice.snapshot().input?.level, 0);
  const finishing = voice.finish();
  assert.equal(voice.snapshot().phase, "preparing");
  assert.match(voice.snapshot().notice, /No audio has been sent/);
  feedback[1]({ level: 1, elapsedMillis: 3000 });
  assert.equal(voice.snapshot().input?.level, 0);
  assert.equal(uploads, 0);
  voice.cancel();
  prepared.resolve(audio());
  await finishing;
  assert.equal(uploads, 0);
  assert.equal(voice.snapshot().input, undefined);
});

test("local codec/device/short-recording failures never upload and identify their recovery stage", async () => {
  for (const code of ["decode", "capture-ended", "too-short"] as const) {
    let uploads = 0;
    const voice = createAssistantVoice({
      capture: async () => ({
        finish: async () => {
          throw new VoiceError(code);
        },
        cancel() {},
      }),
      transcribe: async () => {
        uploads++;
        return "ignored";
      },
    });
    await voice.start(scope);
    await voice.finish();
    assert.equal(voice.snapshot().errorCode, code);
    assert.equal(voice.snapshot().failureAt, "preparing");
    assert.match(voice.snapshot().notice, /No audio was sent/);
    assert.equal(uploads, 0);
  }
});
