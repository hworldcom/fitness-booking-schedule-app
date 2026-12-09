import assert from "node:assert/strict";
import test from "node:test";
import type { Model } from "@ricky0123/vad-web/dist/models";
import { prepareSpeechDetector } from "@/assistant/client/speech-detector";
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fixture() {
  let releases = 0,
    resets = 0;
  const frame = deferred<{ isSpeech: number; notSpeech: number }>();
  const model: Model = {
    process: () => frame.promise,
    reset_state: () => {
      resets++;
    },
    release: async () => {
      releases++;
    },
  };
  return { model, frame, counts: () => ({ releases, resets }) };
}

test("cancelled/timed-out preparation releases a late model without opening a microphone", async () => {
  for (const action of ["abort", "timeout"]) {
    const f = fixture(),
      loaded = deferred<Model>(),
      c = new AbortController();
    const preparing = prepareSpeechDetector(c.signal, {
      load: () => loaded.promise,
      timeoutMillis: 5,
    });
    if (action === "abort") {
      c.abort();
      loaded.resolve(f.model);
    }
    assert.equal(await preparing, null);
    if (action === "timeout") loaded.resolve(f.model);
    await tick();
    assert.equal(f.counts().releases, 1);
  }
});

test("model failure returns manual completion, and close before attach is safe/idempotent", async () => {
  assert.equal(
    await prepareSpeechDetector(new AbortController().signal, {
      load: async () => {
        throw Error("unavailable");
      },
    }),
    null,
  );
  const f = fixture(),
    c = new AbortController();
  const detector = await prepareSpeechDetector(c.signal, {
    load: async () => f.model,
  });
  detector!.close();
  detector!.close();
  c.abort();
  await tick();
  assert.deepEqual(f.counts(), { releases: 1, resets: 1 });
});

test("closing an in-flight frame fences probabilities and releases/reset state after processing", async () => {
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioWorkletNode",
  );
  const nodes: FakeNode[] = [];
  let disconnected = 0,
    closed = 0,
    stops = 0;
  class FakeNode {
    port = {
      onmessage: null as null | ((event: MessageEvent) => void),
      postMessage: () => {
        stops++;
      },
      close: () => {
        closed++;
      },
    };
    constructor() {
      nodes.push(this);
    }
    disconnect() {
      disconnected++;
    }
  }
  Object.defineProperty(globalThis, "AudioWorkletNode", {
    configurable: true,
    value: FakeNode,
  });
  try {
    const f = fixture();
    const c = new AbortController();
    const detector = await prepareSpeechDetector(c.signal, {
      load: async () => f.model,
    });
    const context = {
      audioWorklet: { addModule: async () => {} },
    } as unknown as AudioContext;
    const source = {
      connect: () => {},
      disconnect: () => {},
    } as unknown as MediaStreamAudioSourceNode;
    let callbacks = 0;
    await detector!.attach(source, context, () => {
      callbacks++;
    });
    nodes.at(-1)!.port.onmessage!({
      data: { message: "AUDIO_FRAME", data: new Float32Array(512).buffer },
    } as MessageEvent);
    detector!.close();
    assert.equal(f.counts().releases, 0);
    f.frame.resolve({ isSpeech: 0.95, notSpeech: 0.05 });
    await tick();
    await tick();
    assert.equal(callbacks, 0);
    assert.deepEqual(f.counts(), { releases: 1, resets: 1 });
    assert.deepEqual(
      { disconnected, closed, stops },
      { disconnected: 1, closed: 1, stops: 1 },
    );
  } finally {
    if (original)
      Object.defineProperty(globalThis, "AudioWorkletNode", original);
    else Reflect.deleteProperty(globalThis, "AudioWorkletNode");
  }
});

test("a stalled worklet falls back promptly and late loading cannot reconnect released audio", async () => {
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioWorkletNode",
  );
  let nodes = 0,
    connections = 0;
  Object.defineProperty(globalThis, "AudioWorkletNode", {
    configurable: true,
    value: class {
      constructor() {
        nodes++;
      }
    },
  });
  try {
    const f = fixture(),
      workletLoaded = deferred<void>();
    const detector = await prepareSpeechDetector(new AbortController().signal, {
      load: async () => f.model,
      workletTimeoutMillis: 5,
    });
    const context = {
      audioWorklet: { addModule: () => workletLoaded.promise },
    } as unknown as AudioContext;
    const source = {
      connect: () => {
        connections++;
      },
    } as unknown as MediaStreamAudioSourceNode;
    await assert.rejects(detector!.attach(source, context, () => {}));
    detector!.close();
    workletLoaded.resolve();
    await tick();
    assert.deepEqual({ nodes, connections }, { nodes: 0, connections: 0 });
    assert.deepEqual(f.counts(), { releases: 1, resets: 1 });
  } finally {
    if (original)
      Object.defineProperty(globalThis, "AudioWorkletNode", original);
    else Reflect.deleteProperty(globalThis, "AudioWorkletNode");
  }
});
