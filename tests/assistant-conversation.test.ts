import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { createAssistantChat } from "@/assistant/client/chat-controller";
import {
  createAssistantVoice,
  VoiceError,
  type VoiceInput,
} from "@/assistant/client/voice-controller";
import {
  createVoiceConversation,
  createTurnEndpoint,
} from "@/assistant/client/voice-conversation";
import { encodeVoiceWav } from "@/assistant/voice-audio";
import type { AssistantToolResult } from "@/domain/assistant";
import { spokenAssistantReply } from "@/assistant/spoken-reply";
import { VOICE_GREETING, VOICE_NO_SPEECH } from "@/assistant/voice-prompts";

const scope = "a".repeat(64);
const flush = async () => {
  for (let i = 0; i < 15; i++)
    await new Promise((resolve) => setTimeout(resolve, 0));
};
async function fixture(holdPrompts = false) {
  let input: (value: VoiceInput) => void = () => {},
    limit = () => {};
  let captures = 0,
    releases = 0,
    uploads = 0,
    applies = 0;
  let interrupted = false,
    terminalError = false;
  let transcript = "Show my working hours",
    visible = true;
  let result: AssistantToolResult = {
    state: "ready",
    data: { message: "Tuesday: 14:00–18:00 at Studio." },
  };
  let pending: AssistantToolResult | null = null;
  let transcribing: (() => Promise<string>) | null = null;
  const sends: Record<string, unknown>[] = [];
  const spoken: string[] = [];
  const prompts: string[] = [];
  let finishSpeech = () => {},
    failSpeech = () => {};
  const chat = createAssistantChat(
    async (url, init) => {
      if (String(url).startsWith("/api/assistant/commands")) {
        if (init?.method !== "POST")
          return Response.json({ state: "ready", scope, pending });
        const request = JSON.parse(String(init.body));
        if (request.action === "apply") {
          applies++;
          pending = {
            state: "committed",
            operationId: request.operationId,
            target: "fixture",
            revision: 1,
            data: { message: "Working hours saved." },
          };
        }
        if (request.action === "ack") {
          const value = pending;
          pending = null;
          return Response.json(value);
        }
        return Response.json(pending);
      }
      if (init?.method !== "POST")
        return Response.json({ state: "ready", scope, pending });
      const request = JSON.parse(String(init.body));
      sends.push(request);
      if (result.operationId) pending = result;
      return new Response(
        [
          { type: "start" },
          { type: "tool", result },
          ...(interrupted
            ? []
            : [
                terminalError
                  ? { type: "error", code: "provider" }
                  : { type: "done" },
              ]),
        ]
          .map(
            (e) =>
              JSON.stringify({ ...e, scope, turnId: request.turnId }) + "\n",
          )
          .join(""),
        { headers: { "content-type": "application/x-ndjson" } },
      );
    },
    () => {},
    randomUUID,
  );
  chat.open();
  await chat.readiness();
  const voice = createAssistantVoice({
    capture: async (_signal, _limit, meter) => {
      input = meter;
      limit = () => conversation.limit();
      captures++;
      return {
        finish: async () => encodeVoiceWav([new Float32Array(16000)], 16000),
        cancel: () => {
          releases++;
        },
      };
    },
    transcribe: async () => {
      uploads++;
      return transcribing ? transcribing() : transcript;
    },
  });
  const conversation = createVoiceConversation({
    chat,
    voice,
    ready: () => true,
    visible: () => visible,
    context: () => "general",
    stopSpeech: () => {},
    speak: (_id, text, done, failed) => {
      if (text === VOICE_GREETING || text === VOICE_NO_SPEECH) {
        prompts.push(text);
        if (!holdPrompts) {
          queueMicrotask(done);
          return;
        }
      } else spoken.push(text);
      finishSpeech = done;
      failSpeech = failed;
    },
  });
  const disconnect = conversation.connect();
  return {
    chat,
    voice,
    conversation,
    sends,
    spoken,
    prompts,
    disconnect,
    errorResponse: () => {
      terminalError = true;
    },
    interruptResponse: () => {
      interrupted = true;
    },
    counts: () => ({ captures, releases, uploads, applies }),
    transcript: (text: string) => {
      transcript = text;
    },
    result: (value: AssistantToolResult) => {
      result = value;
    },
    transcribing: (value: () => Promise<string>) => {
      transcribing = value;
    },
    input: (level: number | null, elapsedMillis: number) =>
      input({
        level,
        elapsedMillis,
        detector: "ready",
        speech: level === null ? null : level > 0.04 ? 0.9 : 0.01,
      }),
    limit: () => limit(),
    hidden: () => {
      visible = false;
      conversation.hidden();
    },
    visible: () => {
      visible = true;
    },
    done: () => finishSpeech(),
    completion: () => finishSpeech,
    fail: () => failSpeech(),
    async utterance() {
      for (let ms = 100; ms <= 2300; ms += 100)
        input({
          level: 0.5,
          elapsedMillis: ms,
          detector: "ready",
          speech: ms <= 400 ? 0.9 : 0.01,
        });
      await flush();
    },
  };
}

test("endpoint waits for sustained signal and trailing quiet, never treats silence/unavailable noise/limit as a command", () => {
  const endpoint = createTurnEndpoint();
  assert.equal(
    endpoint({
      detector: "ready",
      speech: 0.01,
      level: 0,
      elapsedMillis: 1000,
    }),
    null,
  );
  assert.equal(
    endpoint({
      detector: "ready",
      speech: 0.9,
      level: 0.2,
      elapsedMillis: 1100,
    }),
    null,
  );
  assert.equal(
    endpoint({
      detector: "ready",
      speech: 0.9,
      level: 0.2,
      elapsedMillis: 1200,
    }),
    null,
  );
  assert.equal(
    endpoint({
      detector: "ready",
      speech: 0.01,
      level: 0,
      elapsedMillis: 2799,
    }),
    null,
  );
  assert.equal(
    endpoint({
      detector: "ready",
      speech: 0.01,
      level: 0,
      elapsedMillis: 2800,
    }),
    "finish",
  );
  assert.equal(
    createTurnEndpoint()({
      detector: "ready",
      speech: 0.01,
      level: 0.7,
      elapsedMillis: 8000,
    }),
    "quiet",
  );
  const missing = createTurnEndpoint();
  assert.equal(missing({ level: null, elapsedMillis: 0 }), null);
  assert.equal(missing({ level: null, elapsedMillis: 2500 }), null);
  assert.equal(
    createTurnEndpoint()({ level: 0.9, elapsedMillis: 30000 }),
    "limit",
  );
  const click = createTurnEndpoint();
  click({ detector: "ready", speech: 0.9, level: 0.9, elapsedMillis: 50 });
  assert.equal(
    click({ detector: "ready", speech: 0.01, level: 0.7, elapsedMillis: 8000 }),
    "quiet",
  );
});

test("one explicit Start submits two voice turns after pauses and resumes only after each spoken reply", async () => {
  const f = await fixture();
  assert.equal(f.counts().captures, 0);
  f.conversation.start();
  await flush();
  assert.equal(f.conversation.snapshot().phase, "listening");
  assert.equal(f.counts().uploads, 0);
  await f.utterance();
  assert.equal(f.sends.length, 1);
  assert.equal(f.sends[0].channel, "voice");
  assert.equal(f.conversation.snapshot().phase, "speaking");
  assert.equal(f.counts().captures, 1);
  f.done();
  await flush();
  assert.equal(f.counts().captures, 2);
  f.transcript("only next week");
  await f.utterance();
  assert.equal(f.sends.length, 2);
  assert.match(
    JSON.stringify(f.sends[1].messages),
    /Show my working hours.*only next week/,
  );
  assert.equal(f.counts().uploads, 2);
  f.conversation.end();
  f.done();
  await flush();
  assert.equal(f.counts().captures, 2);
  f.disconnect();
});

test("nonspeech noise pauses without upload; a capped turn recovers a draft and only explicit Send submits it", async () => {
  const silent = await fixture();
  silent.conversation.start();
  await flush();
  silent.input(0, 8000);
  await flush();
  assert.equal(silent.conversation.snapshot().phase, "paused");
  assert.equal(silent.counts().uploads, 0);
  silent.disconnect();
  const f = await fixture();
  f.conversation.start();
  await flush();
  f.limit();
  await flush();
  assert.equal(f.conversation.snapshot().phase, "paused");
  assert.equal(f.counts().uploads, 1);
  assert.equal(f.sends.length, 0);
  assert.equal(f.chat.snapshot().draft, "Show my working hours");
  assert.match(f.conversation.snapshot().notice, /30-second limit/);
  f.chat.draft("Show my session types");
  f.conversation.sendReviewed();
  f.conversation.sendReviewed();
  await flush();
  assert.equal(f.sends.length, 1);
  assert.equal(f.sends[0].channel, "voice");
  assert.equal(f.counts().uploads, 1);
  assert.equal(f.conversation.snapshot().phase, "speaking");
  f.disconnect();
});

test("muting and typing cancel input, keep the draft and require explicit Resume", async () => {
  const f = await fixture();
  f.conversation.start();
  await flush();
  f.conversation.mute();
  await f.utterance();
  assert.equal(f.counts().uploads, 0);
  assert.equal(f.conversation.snapshot().muted, true);
  f.conversation.resume();
  await flush();
  f.conversation.pause("Using typing");
  f.chat.draft("Tuesday 2–6 at Studio");
  await f.utterance();
  assert.equal(f.chat.snapshot().draft, "Tuesday 2–6 at Studio");
  assert.equal(f.sends.length, 0);
  f.conversation.resume();
  await flush();
  assert.equal(f.conversation.snapshot().phase, "paused");
  f.disconnect();
});

test("visibility pauses capture/transcription and late transcript cannot submit after Resume", async () => {
  const f = await fixture();
  let resolve!: (value: string) => void;
  f.transcribing(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  f.conversation.start();
  await flush();
  await f.utterance();
  assert.equal(f.counts().uploads, 1);
  f.hidden();
  f.visible();
  resolve("Archive Strength");
  await flush();
  assert.equal(f.sends.length, 0);
  assert.equal(f.conversation.snapshot().phase, "paused");
  f.disconnect();
});

test("background output can finish but never silently restarts the microphone", async () => {
  const f = await fixture();
  f.conversation.start();
  await flush();
  await f.utterance();
  f.hidden();
  f.done();
  f.visible();
  await flush();
  assert.equal(f.counts().captures, 1);
  assert.equal(f.conversation.snapshot().phase, "paused");
  f.conversation.resume();
  await flush();
  assert.equal(f.counts().captures, 2);
  f.disconnect();
});

test("voice Apply targets the exact already visible canonical proposal with no second model turn", async () => {
  const f = await fixture();
  f.result({
    state: "needs-input",
    operationId: randomUUID(),
    data: {
      applyMode: "review",
      summary: "Replace Tuesday 14:00–18:00 at Studio.",
    },
  });
  f.conversation.start();
  await flush();
  await f.utterance();
  f.done();
  await flush();
  f.transcript("Apply that.");
  await f.utterance();
  assert.equal(f.counts().applies, 1);
  assert.equal(f.sends.length, 1);
  assert.match(f.spoken.at(-1)!, /saved/i);
  f.disconnect();
});

test("bare/quoted agreement and reviewed map pins cannot voice Apply", async () => {
  for (const text of ["yes", 'say "Apply that"', "Apply that"]) {
    const f = await fixture();
    f.result({
      state: "needs-input",
      operationId: randomUUID(),
      data: {
        applyMode: "review",
        summary: "Address change",
        mapPoint: { latitude: 52, longitude: 13 },
      },
    });
    f.conversation.start();
    await flush();
    await f.utterance();
    f.done();
    await flush();
    // A pin review pauses capture; even forcing an old callback cannot apply it.
    f.transcript(text);
    await f.utterance();
    assert.equal(f.counts().applies, 0);
    assert.equal(f.sends.length, 1);
    f.disconnect();
  }
});

test("unknown writes and failed/empty transcription pause without retry", async () => {
  for (const kind of ["unknown", "empty", "failed"]) {
    const f = await fixture();
    if (kind === "unknown")
      f.result({
        state: "unknown",
        operationId: randomUUID(),
        data: { message: "Outcome not verified" },
      });
    if (kind === "empty") f.transcript(" ");
    if (kind === "failed")
      f.transcribing(async () => {
        throw Error("offline");
      });
    f.conversation.start();
    await flush();
    await f.utterance();
    if (kind === "unknown") {
      assert.match(f.spoken.at(-1)!, /Verify its outcome/);
      f.done();
    }
    await flush();
    assert.equal(f.conversation.snapshot().phase, "paused");
    assert.equal(f.counts().uploads, 1);
    assert.equal(f.counts().captures, 1);
    f.disconnect();
  }
});

test("End, actor departure and stopped/failed playback fence late starts and never retry", async () => {
  for (const stop of ["end", "actor", "output", "failure", "interrupt"]) {
    const f = await fixture();
    f.conversation.start();
    await flush();
    await f.utterance();
    if (stop === "end") f.conversation.end();
    if (stop === "actor") f.chat.clear();
    if (stop === "output") f.conversation.stopPlayback();
    if (stop === "failure") f.fail();
    if (stop === "interrupt") f.conversation.interrupt();
    f.done();
    await flush();
    assert.equal(f.counts().uploads, 1);
    assert.equal(f.sends.length, 1);
    assert.equal(f.counts().captures, stop === "interrupt" ? 2 : 1);
    f.disconnect();
  }
});

test("concise replies prioritize uncertain/review status, exact times and truthful results", () => {
  const read = {
    role: "assistant" as const,
    text: "Saved!",
    results: [
      {
        state: "ready" as const,
        data: {
          timezone: "Europe/Berlin",
          items: [
            {
              weekday: "Tuesday",
              hours: [{ location: "Studio", hours: ["14:00–18:00"] }],
            },
          ],
        },
      },
    ],
  };
  const spoken = spokenAssistantReply(read, { concise: true });
  assert.match(spoken, /two p.m. to six p.m. at Studio/);
  assert.doesNotMatch(spoken, /Saved/);
  const unknown = spokenAssistantReply(
    {
      ...read,
      results: [
        ...read.results,
        { state: "unknown", operationId: randomUUID() },
      ],
    },
    { concise: true },
  );
  assert.match(unknown, /^A submitted change may have completed/);
  assert.ok(unknown.length < 800);
});

test("ordinary agreement cannot apply a pending proposal, and clearing the task fences an old voice confirmation", async () => {
  for (const text of ["yes", 'say "Apply that"', "Apply that"]) {
    const f = await fixture();
    f.result({
      state: "needs-input",
      operationId: randomUUID(),
      data: { applyMode: "review", summary: "Replace Tuesday hours." },
    });
    f.conversation.start();
    await flush();
    await f.utterance();
    f.done();
    await flush();
    if (text === "Apply that") f.chat.newChat();
    f.transcript(text);
    await f.utterance();
    assert.equal(f.counts().applies, 0);
    assert.equal(f.sends.length, 1);
    assert.equal(f.conversation.snapshot().phase, "paused");
    f.disconnect();
  }
});

test("transcription access denial clears private scope and ends voice rather than hiding denial as a recording error", async () => {
  const f = await fixture();
  f.transcribing(async () => {
    throw new VoiceError("denied");
  });
  f.conversation.start();
  await flush();
  await f.utterance();
  assert.equal(f.conversation.snapshot().phase, "off");
  assert.equal(f.conversation.snapshot().transcript, "");
  assert.equal(f.sends.length, 0);
  assert.equal(f.counts().captures, 1);
  f.disconnect();
});

test("an interrupted reply with partial results never auto-plays or restarts capture", async () => {
  const f = await fixture();
  f.interruptResponse();
  f.conversation.start();
  await flush();
  await f.utterance();
  assert.equal(f.chat.snapshot().replyComplete, false);
  assert.equal(f.conversation.snapshot().phase, "paused");
  assert.equal(f.spoken.length, 0);
  assert.equal(f.counts().captures, 1);
  assert.equal(f.sends.length, 1);
  f.disconnect();
});

test("a later provider error does not restart listening even after a verified direct-save result", async () => {
  const f = await fixture();
  f.errorResponse();
  f.result({
    state: "needs-input",
    operationId: randomUUID(),
    data: { applyMode: "direct", summary: "Replace Tuesday hours." },
  });
  f.conversation.start();
  await flush();
  await f.utterance();
  assert.equal(f.counts().applies, 1);
  assert.equal(f.chat.snapshot().replyComplete, false);
  assert.equal(f.conversation.snapshot().phase, "paused");
  assert.equal(f.spoken.length, 0);
  assert.equal(f.counts().captures, 1);
  assert.equal(f.sends.length, 1);
  f.disconnect();
});

test("explicit Send now finishes one noisy turn exactly once without waiting for quiet", async () => {
  const f = await fixture();
  f.conversation.start();
  await flush();
  f.input(0.8, 300);
  f.conversation.sendNow();
  f.conversation.sendNow();
  f.limit();
  await flush();
  assert.equal(f.counts().uploads, 1);
  assert.equal(f.sends.length, 1);
  assert.equal(f.conversation.snapshot().phase, "speaking");
  f.disconnect();
});
test("actual typing while already paused preserves the cap recovery reason", async () => {
  const f = await fixture();
  f.conversation.start();
  await flush();
  f.limit();
  await flush();
  const notice = f.conversation.snapshot().notice;
  f.conversation.typing();
  assert.equal(f.conversation.snapshot().notice, notice);
  assert.equal(f.chat.snapshot().draft, "Show my working hours");
  f.disconnect();
});

test("a capped Apply that is held for review and cannot confirm a pending change", async () => {
  const f = await fixture();
  f.result({
    state: "needs-input",
    operationId: randomUUID(),
    data: { applyMode: "review", summary: "Replace Tuesday hours" },
  });
  f.conversation.start();
  await flush();
  await f.utterance();
  f.done();
  await flush();
  f.transcript("Apply that");
  f.limit();
  await flush();
  assert.equal(f.counts().applies, 0);
  assert.equal(f.chat.snapshot().draft, "Apply that");
  assert.equal(f.sends.length, 1);
  f.conversation.sendReviewed();
  await flush();
  assert.equal(f.counts().applies, 0);
  assert.equal(f.sends.length, 1);
  f.disconnect();
});

test("Start greets before capture once; Resume skips greeting and End fences a late cue", async () => {
  const f = await fixture(true);
  f.conversation.start();
  assert.equal(f.conversation.snapshot().prompt, "greeting");
  assert.deepEqual(f.prompts, [VOICE_GREETING]);
  assert.equal(f.counts().captures, 0);
  f.done();
  f.done();
  await flush();
  assert.equal(f.counts().captures, 1);
  f.conversation.mute();
  f.conversation.resume();
  await flush();
  assert.equal(f.prompts.length, 1);
  assert.equal(f.counts().captures, 2);
  f.conversation.end();
  f.conversation.start();
  assert.equal(f.prompts.length, 2);
  f.conversation.end();
  f.done();
  await flush();
  assert.equal(f.counts().captures, 2);
  f.disconnect();
});
test("a skipped or unavailable greeting still permits capture; stale cue callbacks cannot start twice", async () => {
  for (const action of ["skip", "unavailable"]) {
    const f = await fixture(true);
    f.conversation.start();
    if (action === "skip") f.conversation.interrupt();
    else f.fail();
    await flush();
    assert.equal(f.counts().captures, 1);
    f.done();
    await flush();
    assert.equal(f.counts().captures, 1);
    f.disconnect();
  }
});
test("quiet and empty transcription speak recovery with mic off, then wait for explicit Resume without a chat turn", async () => {
  const f = await fixture(true);
  f.conversation.start();
  f.done();
  await flush();
  f.input(0, 8000);
  assert.equal(f.conversation.snapshot().prompt, "no-speech");
  assert.equal(f.voice.snapshot().phase, "idle");
  assert.equal(f.counts().uploads, 0);
  assert.equal(f.sends.length, 0);
  f.done();
  await flush();
  assert.equal(f.conversation.snapshot().phase, "paused");
  assert.equal(f.counts().captures, 1);
  f.conversation.resume();
  await flush();
  f.transcript("");
  f.conversation.sendNow();
  await flush();
  assert.equal(f.conversation.snapshot().prompt, "no-speech");
  assert.deepEqual(f.prompts, [
    VOICE_GREETING,
    VOICE_NO_SPEECH,
    VOICE_NO_SPEECH,
  ]);
  assert.equal(f.counts().uploads, 1);
  f.done();
  await flush();
  assert.equal(f.conversation.snapshot().phase, "paused");
  assert.equal(f.counts().captures, 2);
  assert.equal(f.sends.length, 0);
  f.disconnect();
});
test("typing and hidden tabs fence greeting completion; unknown transcription is not narrated as silence", async () => {
  for (const action of ["typing", "hidden"]) {
    const f = await fixture(true);
    f.conversation.start();
    if (action === "typing") {
      f.conversation.typing();
      f.chat.draft("Keep my correction");
    } else f.hidden();
    f.done();
    await flush();
    assert.equal(f.counts().captures, 0);
    assert.equal(f.conversation.snapshot().phase, "paused");
    if (action === "typing")
      assert.equal(f.chat.snapshot().draft, "Keep my correction");
    f.disconnect();
  }
  const f = await fixture();
  f.transcribing(async () => {
    throw new VoiceError("unknown");
  });
  f.conversation.start();
  await flush();
  await f.utterance();
  assert.deepEqual(f.prompts, [VOICE_GREETING]);
  assert.equal(f.conversation.snapshot().phase, "paused");
  f.disconnect();
});

test("a new chat turn replaces the greeting label and a stale greeting completion cannot own its reply", async () => {
  const f = await fixture(true);
  f.conversation.start();
  const oldGreeting = f.completion();
  f.chat.draft("Show my hours");
  await f.chat.send("general");
  await flush();
  assert.equal(f.conversation.snapshot().phase, "speaking");
  assert.equal(f.conversation.snapshot().prompt, undefined);
  oldGreeting();
  await flush();
  assert.equal(f.counts().captures, 0);
  assert.equal(f.conversation.snapshot().phase, "speaking");
  f.done();
  await flush();
  assert.equal(f.counts().captures, 1);
  f.disconnect();
});
