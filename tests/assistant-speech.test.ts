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
import {
  cloudSpeech,
  playCloudSpeech,
  type SpeechAudio,
} from "@/assistant/client/cloud-speech";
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
    play: (_bytes, started) => {
      events.push("play");
      started();
      return {
        stop: () => {
          events.push("release");
        },
        retry: () => {
          events.push("retry");
          started();
        },
      };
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
  assert.deepEqual(f.modes, ["preparing", "starting", "cloud"]);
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
test("generated speech transport allows delivery beyond its former client deadline", async (t) => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => timeout(ms / 100));
  const wav = speechWav(new Uint8Array(100));
  const bytes = await cloudSpeech(
    "scope",
    "Verified reply.",
    "id",
    new AbortController().signal,
    async (_url, init) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 450);
        init?.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(init.signal?.reason);
          },
          { once: true },
        );
      });
      return new Response(Uint8Array.from(wav).buffer, {
        headers: {
          "content-type": "audio/wav",
          "x-assistant-scope": "scope",
          "x-assistant-request": "id",
        },
      });
    },
  );
  assert.deepEqual(bytes, wav);
});
test("narration rejection survives a failed local fallback without exposing provider content", async () => {
  for (const rejection of ["transcript", "incomplete"] as const) {
    let reported = "",
      requests = 0;
    const f = fixture({
      cloud: async () =>
        cloudSpeech(
          "scope",
          "Verified reply.",
          "id",
          new AbortController().signal,
          async () => {
            requests++;
            return Response.json(
              {
                state: "unavailable",
                stage: "settlement",
                rejection,
                private: "never display",
              },
              { status: 503 },
            );
          },
        ),
      local: () => false,
    });
    await f.speech.play(
      "scope",
      "Verified reply.",
      true,
      () => {},
      () => {},
      (_denied, reason) => {
        reported = reason ?? "";
      },
    );
    assert.equal(reported, rejection);
    assert.equal(requests, 1);
    assert.equal(f.speech.active(), false);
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

test("blocked prepared audio retries on a new gesture without another cloud request", async () => {
  let blocked!: (blocked: boolean) => void,
    started!: () => void,
    retries = 0;
  const f = fixture({
    play: (_bytes, onStarted, _done, onFailed) => {
      blocked = onFailed;
      started = onStarted;
      return {
        stop() {},
        retry() {
          retries++;
        },
      };
    },
  });
  await f.play();
  assert.deepEqual(f.modes, ["preparing", "starting"]);
  blocked(true);
  assert.equal(f.modes.at(-1), "ready");
  assert.ok(!f.modes.includes("cloud"));
  f.speech.resume();
  assert.equal(retries, 1);
  blocked(true);
  f.speech.resume();
  assert.equal(retries, 2);
  started();
  assert.equal(f.modes.at(-1), "cloud");
  assert.equal(f.events.filter((e) => e === "cloud").length, 1);
  f.speech.stop();
  f.speech.resume();
  started();
  assert.equal(retries, 2);
  assert.equal(f.modes.at(-1), "cloud");
});
test("media playback is confirmed only after play resolves; cancellation fences late start", async () => {
  let resolve!: () => void,
    starts = 0,
    revoked = 0,
    paused = 0;
  const media: SpeechAudio = {
    play: () =>
      new Promise<void>((r) => {
        resolve = r;
      }),
    pause: () => {
      paused++;
    },
    load() {},
    removeAttribute() {},
    onended: null,
    onerror: null,
  };
  const p = playCloudSpeech(
    speechWav(new Uint8Array(100)),
    () => starts++,
    () => {},
    () => assert.fail("unexpected failure"),
    {
      url: () => "blob:fixture",
      revoke: () => {
        revoked++;
      },
      audio: () => media,
    },
  );
  assert.equal(starts, 0);
  p.stop();
  resolve();
  await Promise.resolve();
  assert.equal(starts, 0);
  assert.equal(revoked, 1);
  assert.equal(paused, 1);
  p.stop();
  assert.equal(revoked, 1);
});
test("media permission rejection retains a single clip; gesture retry starts and completion releases it", async () => {
  let permitted = false,
    started = 0,
    done = 0,
    revoked = 0,
    created = 0;
  const errors: boolean[] = [];
  const media: SpeechAudio = {
    play: () =>
      permitted
        ? Promise.resolve()
        : Promise.reject(new DOMException("blocked", "NotAllowedError")),
    pause() {},
    load() {},
    removeAttribute() {},
    onended: null,
    onerror: null,
  };
  const p = playCloudSpeech(
    speechWav(new Uint8Array(100)),
    () => started++,
    () => done++,
    (b) => errors.push(b),
    {
      url: () => {
        created++;
        return "blob:fixture";
      },
      revoke: () => {
        revoked++;
      },
      audio: () => media,
    },
  );
  await Promise.resolve();
  assert.deepEqual(errors, [true]);
  assert.equal(started, 0);
  assert.equal(revoked, 0);
  permitted = true;
  p.retry();
  await Promise.resolve();
  assert.equal(started, 1);
  assert.equal(created, 1);
  media.onended?.call(media as HTMLMediaElement, new Event("ended"));
  assert.equal(done, 1);
  assert.equal(revoked, 1);
});
test("unsupported media releases the prepared clip and reports a distinct playback failure", async () => {
  let revoked = 0;
  const errors: boolean[] = [];
  const media: SpeechAudio = {
    play: () => Promise.reject(new DOMException("codec", "NotSupportedError")),
    pause() {},
    load() {},
    removeAttribute() {},
    onended: null,
    onerror: null,
  };
  const p = playCloudSpeech(
    speechWav(new Uint8Array(100)),
    () => assert.fail("false start"),
    () => {},
    (b) => errors.push(b),
    {
      url: () => "blob:fixture",
      revoke: () => {
        revoked++;
      },
      audio: () => media,
    },
  );
  await Promise.resolve();
  assert.deepEqual(errors, [false]);
  assert.equal(revoked, 1);
  p.retry();
  p.stop();
  assert.equal(revoked, 1);
});

test("successful device fallback still reports the cloud rejection once", async () => {
  const notices: string[] = [];
  const f = fixture({
    cloud: async () => {
      throw new SpeechPlaybackError(false, "transcript");
    },
  });
  await f.speech.play(
    "scope",
    "Verified reply.",
    true,
    () => {},
    () => {},
    () => {},
    (reason) => notices.push(reason),
  );
  assert.deepEqual(notices, ["transcript"]);
  assert.equal(f.events.filter((e) => e === "local").length, 1);
  assert.ok(!f.events.includes("play"));
});

test("cloud budget, pressure and unknown outcomes retain their category through one device fallback", async () => {
  for (const reason of ["budget", "limit", "unknown"] as const) {
    const f = fixture({
      cloud: async () => {
        throw new SpeechPlaybackError(false, reason);
      },
    });
    const notices: string[] = [];
    await f.speech.play(
      "scope",
      "Hello",
      true,
      () => {},
      () => {},
      () => {},
      (r) => notices.push(r),
    );
    assert.deepEqual(notices, [reason]);
    assert.equal(f.events.filter((e) => e === "local").length, 1);
    await assert.rejects(
      cloudSpeech(
        "scope",
        "Hello",
        "id",
        new AbortController().signal,
        async () => Response.json({ state: reason }, { status: 429 }),
      ),
      (error: unknown) =>
        error instanceof SpeechPlaybackError && error.reason === reason,
    );
  }
});
