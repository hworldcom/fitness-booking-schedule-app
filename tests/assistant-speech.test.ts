import assert from "node:assert/strict";
import test from "node:test";
import {
  createReplySpeech,
  SpeechPlaybackError,
  type ReplySpeechPorts,
} from "@/assistant/client/reply-speech";
import {
  sameSpeechTranscript,
  speechWav,
  validSpeechText,
} from "@/assistant/speech-output";
import { cloudSpeech } from "@/assistant/client/cloud-speech";
test("speech preserves words, negation and times rather than accepting plausible rewritten results", () => {
  assert.equal(
    sameSpeechTranscript("At five p.m., not seven.", "At five pm — not seven!"),
    true,
  );
  for (const other of [
    "At five pm, seven.",
    "At seven pm, not five.",
    "Your change is saved.",
  ])
    assert.equal(
      sameSpeechTranscript("At five p.m., not seven.", other),
      false,
    );
  assert.equal(validSpeechText("x".repeat(2049)), false);
  assert.equal(validSpeechText("\u0000"), false);
});
function fixture(patch: Partial<ReplySpeechPorts> = {}) {
  const events: string[] = [],
    modes: string[] = [];
  let done = 0,
    denied = false;
  const ports: ReplySpeechPorts = {
    cloud: async () => {
      events.push("cloud");
      return speechWav(new Uint8Array(100));
    },
    play: () => {
      events.push("play");
      return () => events.push("release");
    },
    local: () => {
      events.push("local");
      return true;
    },
    stopLocal: () => events.push("stop-local"),
    id: () => "fixture-id",
    ...patch,
  };
  const speech = createReplySpeech(ports),
    play = () =>
      speech.play(
        "scope",
        "Verified reply.",
        true,
        (m) => modes.push(m),
        () => done++,
        (d) => {
          denied = d;
        },
      );
  return {
    speech,
    play,
    events,
    modes,
    get done() {
      return done;
    },
    get denied() {
      return denied;
    },
  };
}
test("explicit cloud playback prepares first and releases output on Stop", async () => {
  const f = fixture();
  assert.equal(f.events.length, 0);
  await f.play();
  assert.deepEqual(f.modes, ["preparing", "cloud"]);
  assert.equal(f.events.filter((e) => e === "cloud").length, 1);
  f.speech.stop();
  assert.ok(f.events.includes("release"));
});
test("late cloud completion after cancel or identity replacement cannot play or fall back", async () => {
  let resolve!: (v: Uint8Array) => void;
  const f = fixture({
    cloud: () =>
      new Promise((r) => {
        resolve = r;
      }),
  });
  const pending = f.play();
  f.speech.stop();
  resolve(speechWav(new Uint8Array(100)));
  await pending;
  assert.ok(!f.events.includes("play"));
  assert.ok(!f.events.includes("local"));
  assert.equal(f.done, 0);
});
test("cloud failure uses local voice once, denial never speaks private fallback", async () => {
  for (const denied of [false, true]) {
    let attempts = 0;
    const f = fixture({
      cloud: async () => {
        attempts++;
        throw new SpeechPlaybackError(denied);
      },
    });
    await f.play();
    assert.equal(attempts, 1);
    assert.equal(f.events.includes("local"), !denied);
    assert.equal(f.denied, denied);
  }
});
test("private cloud transport requires matching scope/request and canonical bounded WAV", async () => {
  const wav = speechWav(new Uint8Array(100));
  const transport = (
    headers: Record<string, string>,
    bytes: Uint8Array = wav,
  ) =>
    (async () =>
      new Response(Uint8Array.from(bytes).buffer, {
        headers: {
          "content-type": "audio/wav",
          "x-assistant-scope": "scope",
          "x-assistant-request": "id",
          ...headers,
        },
      })) as typeof fetch;
  assert.equal(
    (
      await cloudSpeech(
        "scope",
        "text",
        "id",
        new AbortController().signal,
        transport({}),
      )
    ).length,
    wav.length,
  );
  for (const headers of [
    { "x-assistant-scope": "foreign" },
    { "x-assistant-request": "old" },
    { "content-type": "audio/mpeg" },
  ] as Record<string, string>[])
    await assert.rejects(
      cloudSpeech(
        "scope",
        "text",
        "id",
        new AbortController().signal,
        transport(headers),
      ),
    );
  const invalid = Uint8Array.from(wav);
  invalid[24] = 0;
  await assert.rejects(
    cloudSpeech(
      "scope",
      "text",
      "id",
      new AbortController().signal,
      transport({}, invalid),
    ),
  );
});
