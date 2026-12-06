export type VoicePhase =
  | "idle"
  | "permission"
  | "listening"
  | "preparing"
  | "transcribing"
  | "review"
  | "error";
export type VoiceInput = Readonly<{
  level: number | null;
  elapsedMillis: number;
}>;
export type VoiceState = Readonly<{
  phase: VoicePhase;
  scope: string;
  transcript: string;
  notice: string;
  errorCode?: VoiceError["code"];
  input?: VoiceInput;
  failureAt?: VoicePhase;
}>;
export type VoiceCapture = { finish(): Promise<Uint8Array>; cancel(): void };
export class VoiceError extends Error {
  constructor(
    readonly code:
      | "permission"
      | "unsupported"
      | "recording"
      | "capture-ended"
      | "decode"
      | "too-short"
      | "unavailable"
      | "limit"
      | "invalid"
      | "unknown"
      | "denied",
  ) {
    super(code);
  }
}
export type VoicePorts = {
  capture(
    signal: AbortSignal,
    limit: () => void,
    input: (value: VoiceInput) => void,
  ): Promise<VoiceCapture>;
  transcribe(
    audio: Uint8Array,
    scope: string,
    requestId: string,
    signal: AbortSignal,
  ): Promise<string>;
  uuid?(): string;
};
const initial = (): VoiceState => ({
  phase: "idle",
  scope: "",
  transcript: "",
  notice: "",
});
const validTranscript = (text: string) =>
  text.trim().length > 0 &&
  text.length <= 4000 &&
  new TextEncoder().encode(text).length <= 12000;
const notices = {
  denied: "Your assistant access changed. Checking access again.",
  permission:
    "Microphone access was denied. Allow it in browser settings, or use the keyboard.",
  unsupported:
    "Recording is not supported here. Open the app in Chrome or Safari, or use the keyboard.",
  recording:
    "Recording stopped before it could be prepared. No audio was sent. Try recording again, or use the keyboard.",
  "capture-ended":
    "The microphone disconnected or stopped. No audio was sent. Check your microphone, then record again or use the keyboard.",
  decode:
    "Your browser could not read the recorded audio. No audio was sent. If using an IDE preview, open the app in Chrome or Safari, or use the keyboard.",
  "too-short":
    "The recording was too short to read. No audio was sent. Speak for a moment before pressing Stop, or use the keyboard.",
  unavailable:
    "Transcription is unavailable. Use the keyboard or make a new recording later.",
  limit:
    "Voice has reached its current limit. You can still use ordinary app editing.",
  invalid: "No usable transcript was returned. Try again, or use the keyboard.",
  unknown:
    "Transcription was interrupted. It has not submitted an app change. A provider charge may still apply; it will not be retried automatically.",
};

// Capture/transcription has no domain-action port. Only explicit transcript
// acceptance can hand text back to the existing editable chat composer.
export function createAssistantVoice(ports: VoicePorts) {
  let state = initial(),
    generation = 0,
    active: AbortController | undefined,
    capture: VoiceCapture | undefined,
    requestId = "";
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<VoiceState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };
  const cancel = () => {
    generation++;
    active?.abort();
    active = undefined;
    capture?.cancel();
    capture = undefined;
    requestId = "";
    state = initial();
    listeners.forEach((listener) => listener());
  };
  const fail = (error: unknown) => {
    const code = error instanceof VoiceError ? error.code : "unavailable";
    capture?.cancel();
    capture = undefined;
    publish({
      phase: "error",
      transcript: "",
      notice: notices[code],
      errorCode: code,
      failureAt: state.phase,
    });
  };
  const finish = async () => {
    if (state.phase !== "listening" || !capture || !active) return;
    const epoch = generation,
      signal = active.signal,
      scope = state.scope,
      id = requestId;
    publish({
      phase: "preparing",
      notice:
        "Preparing your recording on this device. No audio has been sent yet.",
    });
    try {
      const audio = await capture.finish();
      if (epoch !== generation || signal.aborted) return;
      capture?.cancel();
      capture = undefined;
      publish({
        phase: "transcribing",
        notice:
          "Transcribing: sending audio for transcription. Review the text before Send.",
      });
      const text = (await ports.transcribe(audio, scope, id, signal)).trim();
      if (epoch !== generation || signal.aborted) return;
      if (!validTranscript(text)) throw new VoiceError("invalid");
      publish({
        phase: "review",
        transcript: text,
        notice:
          "Review the transcript before sending. Nothing has been changed.",
      });
    } catch (error) {
      if (epoch === generation && !signal.aborted) fail(error);
    }
  };
  return {
    snapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async start(scope: string) {
      if (
        !["idle", "error"].includes(state.phase) ||
        !/^[a-f0-9]{64}$/.test(scope)
      )
        return;
      cancel();
      const epoch = generation,
        controller = new AbortController();
      active = controller;
      requestId = (ports.uuid ?? (() => crypto.randomUUID()))();
      publish({
        phase: "permission",
        scope,
        notice: "Waiting for microphone permission.",
      });
      try {
        const resource = await ports.capture(
          controller.signal,
          () => {
            if (epoch === generation && !controller.signal.aborted)
              void finish();
          },
          (input) => {
            if (
              epoch === generation &&
              !controller.signal.aborted &&
              state.phase === "listening"
            )
              publish({
                input: {
                  level:
                    input.level === null || !Number.isFinite(input.level)
                      ? null
                      : Math.max(0, Math.min(1, input.level)),
                  elapsedMillis: Math.max(
                    0,
                    Math.min(30000, input.elapsedMillis),
                  ),
                },
              });
          },
        );
        if (epoch !== generation || controller.signal.aborted) {
          resource.cancel();
          return;
        }
        capture = resource;
        publish({
          phase: "listening",
          input: { level: null, elapsedMillis: 0 },
          notice:
            "Recording, up to 30 seconds. Stop to transcribe, or cancel to discard.",
        });
      } catch (error) {
        if (epoch === generation && !controller.signal.aborted) fail(error);
      }
    },
    finish,
    cancel,
    edit(text: string) {
      if (
        state.phase !== "review" ||
        text.length > 4000 ||
        new TextEncoder().encode(text).length > 12000
      )
        return false;
      publish({ transcript: text });
      return true;
    },
    takeTranscript(scope: string) {
      if (
        state.phase !== "review" ||
        scope !== state.scope ||
        !validTranscript(state.transcript)
      )
        return null;
      const text = state.transcript.trim();
      cancel();
      return text;
    },
  };
}
