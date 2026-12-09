import {
  VOICE_DETECTOR_ASSET_PATH as base,
  VOICE_DETECTOR_ASSETS as assets,
} from "../voice-detector-assets";
import type { Model } from "@ricky0123/vad-web/dist/models";

let publicModelBytes: Promise<ArrayBuffer> | undefined;
async function loadModel(signal: AbortSignal): Promise<Model> {
  const [ort, { Silero }] = await Promise.all([
    import("onnxruntime-web/wasm"),
    import("@ricky0123/vad-web/dist/models"),
  ]);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = base;
  ort.env.logLevel = "error";
  if (signal.aborted) throw new Error("cancelled");
  publicModelBytes ??= fetch(base + assets.model, {
    cache: "force-cache",
    credentials: "same-origin",
    signal: AbortSignal.timeout(15000),
  })
    .then(async (response) => {
      if (!response.ok) throw new Error("model unavailable");
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 4 * 1024 * 1024) throw new Error("model invalid");
      return bytes;
    })
    .catch((error) => {
      publicModelBytes = undefined;
      throw error;
    });
  const model = await Silero.new(ort, () => publicModelBytes!);
  if (signal.aborted) {
    await model.release();
    throw new Error("cancelled");
  }
  return model;
}
export type LocalSpeechDetector = {
  attach(
    source: MediaStreamAudioSourceNode,
    context: AudioContext,
    probability: (value: number | null) => void,
  ): Promise<void>;
  close(): void;
};

// Static weights are public/cacheable. Recurrent state and all audio belong to
// one capture and are released even when initialization resolves after cancel.
export async function prepareSpeechDetector(
  signal: AbortSignal,
  options: {
    load?: (signal: AbortSignal) => Promise<Model>;
    timeoutMillis?: number;
    workletTimeoutMillis?: number;
  } = {},
): Promise<LocalSpeechDetector | null> {
  let abandoned = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const preparation = (options.load ?? loadModel)(signal).then(
    async (model) => {
      if (abandoned || signal.aborted) {
        await model.release();
        return null;
      }
      return model;
    },
  );
  let model: Model | null;
  try {
    model = await Promise.race([
      preparation,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          abandoned = true;
          resolve(null);
        }, options.timeoutMillis ?? 10000);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
  if (!model) return null;
  let closed = false,
    released = false;
  let node: AudioWorkletNode | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let running: Promise<void> | undefined;
  const release = () => {
    if (released) return;
    released = true;
    try {
      model.reset_state();
    } catch {}
    void model.release().catch(() => {});
  };
  const close = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    if (node) {
      node.port.onmessage = null;
      try {
        node.port.postMessage("SPEECH_STOP");
        node.port.close();
      } catch {}
      try {
        source?.disconnect(node);
        node.disconnect();
      } catch {}
    }
    if (running) void running.finally(release);
    else release();
  };
  signal.addEventListener("abort", close, { once: true });
  if (signal.aborted) close();
  return {
    close,
    async attach(input, context, probability) {
      if (
        closed ||
        !context.audioWorklet ||
        typeof AudioWorkletNode === "undefined"
      )
        throw new Error("detector unavailable");
      let moduleTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          context.audioWorklet.addModule(base + assets.worklet),
          new Promise<never>((_, reject) => {
            moduleTimer = setTimeout(
              () => reject(new Error("detector unavailable")),
              options.workletTimeoutMillis ?? 3000,
            );
          }),
        ]);
      } finally {
        clearTimeout(moduleTimer);
      }
      if (closed) return;
      source = input;
      node = new AudioWorkletNode(context, "vad-helper-worklet", {
        processorOptions: { frameSamples: 512 },
      });
      node.port.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (
          closed ||
          running ||
          !data ||
          typeof data !== "object" ||
          !("message" in data) ||
          data.message !== "AUDIO_FRAME" ||
          !("data" in data) ||
          !(data.data instanceof ArrayBuffer) ||
          data.data.byteLength !== 2048
        )
          return;
        running = model
          .process(new Float32Array(data.data))
          .then((result) => {
            if (!closed)
              probability(
                Number.isFinite(result.isSpeech) &&
                  result.isSpeech >= 0 &&
                  result.isSpeech <= 1
                  ? result.isSpeech
                  : null,
              );
          })
          .catch(() => {
            if (!closed) probability(null);
          })
          .finally(() => {
            running = undefined;
          });
      };
      source.connect(node);
    },
  };
}
