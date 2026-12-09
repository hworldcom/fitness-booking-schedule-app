// Public static weights/runtime only. Never store recordings or transcripts here.
export const VOICE_DETECTOR_ASSET_PATH =
  "/vendor/voice-vad/silero-v5-vad0.0.31-ort1.22.0/";
export const VOICE_DETECTOR_ASSETS = {
  model: "silero_vad_v5.onnx",
  worklet: "vad.worklet.bundle.min.js",
  wasm: "ort-wasm-simd-threaded.wasm",
  bindings: "ort-wasm-simd-threaded.mjs",
} as const;
