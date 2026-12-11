import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createAssistantChat } from "@/assistant/client/chat-controller";
import {
  createAssistantVoice,
  VoiceError,
  type VoiceInput,
} from "@/assistant/client/voice-controller";
import { createVoiceMessage } from "@/assistant/client/voice-message";
const scope = "a".repeat(64);
const flush = async () => {
  for (let i = 0; i < 12; i++)
    await new Promise((resolve) => setTimeout(resolve, 0));
};
async function fixture() {
  const sends: Record<string, unknown>[] = [];
  let uploads = 0,
    captures = 0,
    visible = true,
    ready = true;
  let updateInput: (input: VoiceInput) => void = () => {};
  let transcription: () => Promise<string> = async () =>
    "Show my working hours";
  let captureError: VoiceError | null = null;
  const chat = createAssistantChat(
    async (_url, init) => {
      if (init?.method !== "POST")
        return Response.json({ state: "ready", scope, pending: null });
      const input = JSON.parse(String(init.body));
      sends.push(input);
      return new Response(
        ["start", "done"]
          .map(
            (type) =>
              JSON.stringify({ type, scope, turnId: input.turnId }) + "\n",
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
    capture: async (_signal, _limit, input) => {
      captures++;
      if (captureError) throw captureError;
      updateInput = input;
      return {
        finish: async () => new Uint8Array([1, 2, 3]),
        cancel: () => {},
      };
    },
    transcribe: async () => {
      uploads++;
      return transcription();
    },
  });
  const message = createVoiceMessage({
    voice,
    chat,
    ready: () => ready,
    visible: () => visible,
    context: () => "general",
    stopSpeech: () => {},
  });
  const disconnect = message.connect();
  return {
    chat,
    voice,
    message,
    sends,
    disconnect,
    input: (input: VoiceInput) => updateInput(input),
    counts: () => ({ uploads, captures }),
    transcribe: (work: () => Promise<string>) => {
      transcription = work;
    },
    visible: (value: boolean) => {
      visible = value;
    },
    ready: (value: boolean) => {
      ready = value;
    },
    captureError: (error: VoiceError) => {
      captureError = error;
    },
  };
}

test("Stop appends to unchanged typed text, edits normally and only explicit Send posts once as voice", async () => {
  const f = await fixture();
  f.chat.draft("Please:");
  f.message.start();
  await flush();
  f.message.stop();
  await flush();
  assert.equal(f.chat.snapshot().draft, "Please: Show my working hours");
  assert.equal(f.chat.snapshot().draftChannel, "voice");
  assert.equal(f.sends.length, 0);
  assert.equal(f.message.snapshot().phase, "idle");
  f.chat.draft("Please show Tuesday hours instead");
  await f.chat.send("general");
  assert.equal(f.sends.length, 1);
  assert.equal(f.sends[0].channel, "voice");
  assert.deepEqual(f.counts(), { uploads: 1, captures: 1 });
  f.disconnect();
});

test("recording Send fences double clicks and submits one transcribed request without reopening capture", async () => {
  const f = await fixture();
  f.message.start();
  await flush();
  f.message.send();
  f.message.send();
  f.message.stop();
  await flush();
  assert.equal(f.sends.length, 1);
  assert.equal(f.sends[0].channel, "voice");
  assert.deepEqual(f.counts(), { uploads: 1, captures: 1 });
  assert.equal(f.voice.snapshot().phase, "idle");
  f.disconnect();
});

test("pauses and sustained noise cannot submit manual capture; the cap always stages warned review", async () => {
  const f = await fixture();
  f.message.start();
  await flush();
  for (const elapsedMillis of [200, 1000, 4000, 8000, 16000, 29000])
    f.input({
      level: 0.5,
      elapsedMillis,
      speech: elapsedMillis === 1000 ? 0.9 : 0,
      detector: "ready",
    });
  assert.equal(f.message.snapshot().phase, "listening");
  assert.equal(f.counts().uploads, 0);
  f.message.limit();
  f.message.send();
  await flush();
  assert.equal(f.sends.length, 0);
  assert.equal(f.chat.snapshot().draft, "Show my working hours");
  assert.match(f.message.snapshot().notice, /30-second/);
  f.disconnect();
});

test("a cap arriving while Send is transcribing still forces review", async () => {
  const f = await fixture();
  let resolve!: (text: string) => void;
  f.transcribe(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  f.message.start();
  await flush();
  f.message.send();
  await flush();
  f.message.limit();
  resolve("Change Tuesday hours");
  await flush();
  assert.equal(f.sends.length, 0);
  assert.equal(f.message.snapshot().capped, true);
  assert.equal(f.chat.snapshot().draft, "Change Tuesday hours");
  f.disconnect();
});

test("cancel, close, hidden state, actor departure and newer drafts fence late transcripts and sends", async () => {
  for (const leave of ["cancel", "close", "hidden", "actor", "edit"]) {
    const f = await fixture();
    let resolve!: (text: string) => void;
    f.transcribe(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    f.chat.draft("Original");
    f.message.start();
    await flush();
    f.message.send();
    await flush();
    if (leave === "cancel") f.message.cancel();
    if (leave === "close") f.chat.close();
    if (leave === "hidden") f.visible(false);
    if (leave === "actor") f.chat.clear();
    if (leave === "edit") f.chat.draft("Newer text");
    resolve("Late private transcript");
    await flush();
    assert.equal(f.sends.length, 0);
    assert.equal(f.chat.snapshot().draft.includes("Late"), false);
    if (leave === "edit") assert.equal(f.chat.snapshot().draft, "Newer text");
    f.disconnect();
  }
});

test("microphone/transcription errors preserve typed text and do not retry or submit", async () => {
  for (const code of [
    "permission",
    "decode",
    "budget",
    "unknown",
    "invalid",
  ] as const) {
    const f = await fixture();
    f.chat.draft("My draft");
    if (code === "permission") f.captureError(new VoiceError(code));
    else
      f.transcribe(async () => {
        throw new VoiceError(code);
      });
    f.message.start();
    await flush();
    if (code !== "permission") {
      f.message.send();
      await flush();
    }
    assert.equal(f.message.snapshot().phase, "error");
    assert.equal(f.chat.snapshot().draft, "My draft");
    assert.equal(f.sends.length, 0);
    assert.equal(f.counts().captures, 1);
    f.disconnect();
  }
});

test("draft compare-and-append rejects changed baselines, foreign scope and oversized combined messages", async () => {
  const f = await fixture();
  f.chat.draft("Existing");
  assert.equal(f.chat.acceptVoiceDraft(scope, "New", false, "Older"), false);
  assert.equal(
    f.chat.acceptVoiceDraft("b".repeat(64), "New", false, "Existing"),
    false,
  );
  assert.equal(
    f.chat.acceptVoiceDraft(scope, "x".repeat(4000), false, "Existing"),
    false,
  );
  assert.equal(f.chat.snapshot().draft, "Existing");
  f.ready(false);
  f.message.start();
  await flush();
  assert.equal(f.counts().captures, 0);
  f.disconnect();
});
