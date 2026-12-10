import type { AssistantRequest } from "@/domain/assistant";
import type { AssistantChat } from "./chat-controller";
import type {
  createAssistantVoice,
  VoiceCaptureEnd,
  VoicePhase,
} from "./voice-controller";

export type VoiceMessageState = Readonly<{
  phase: Exclude<VoicePhase, "review">;
  notice: string;
  capped: boolean;
}>;
type Ports = {
  voice: ReturnType<typeof createAssistantVoice>;
  chat: AssistantChat;
  ready(): boolean;
  visible(): boolean;
  context(): AssistantRequest["context"];
  stopSpeech(): void;
};

// Explicit one-message capture. Only Send can submit; Stop and the duration cap
// stage text. Transcription itself never supplies command authority.
export function createVoiceMessage(ports: Ports) {
  let state: VoiceMessageState = { phase: "idle", notice: "", capped: false };
  let scope = "",
    baseline = "",
    send = false;
  let context: AssistantRequest["context"] = "general";
  const listeners = new Set<() => void>();
  const active = () => !["idle", "error"].includes(state.phase);
  const publish = (patch: Partial<VoiceMessageState>) => {
    if (
      Object.entries(patch).every(
        ([key, value]) => state[key as keyof VoiceMessageState] === value,
      )
    )
      return;
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
  };
  const cancel = (notice = "") => {
    scope = "";
    send = false;
    publish({ phase: "idle", notice, capped: false });
    ports.voice.cancel();
  };
  const current = () => {
    const chat = ports.chat.snapshot();
    return (
      chat.open &&
      chat.scope === scope &&
      chat.access === "verified" &&
      chat.readiness === "ready" &&
      !chat.busy &&
      !chat.pending &&
      chat.draft === baseline &&
      ports.visible()
    );
  };
  const chatChanged = () => {
    if (active() && !current()) cancel();
  };
  const voiceChanged = () => {
    if (!active()) return;
    if (!current()) {
      cancel();
      return;
    }
    const voice = ports.voice.snapshot();
    if (voice.phase === "error") {
      const denied = voice.errorCode === "denied";
      publish({
        phase: "error",
        notice: ["invalid", "too-short"].includes(voice.errorCode ?? "")
          ? "Sorry, I didn’t catch that. Try the microphone again, or type your message."
          : voice.notice,
      });
      if (denied) {
        cancel();
        ports.chat.denyAccess();
        void ports.chat.readiness({ recover: false });
      }
      return;
    }
    if (voice.phase !== "review") {
      if (voice.phase !== "idle") publish({ phase: voice.phase });
      return;
    }
    const shouldSend = send && !state.capped,
      capped = state.capped,
      originalScope = scope;
    const text = ports.voice.takeTranscript(scope);
    if (!text || !current()) {
      cancel();
      return;
    }
    // Stop observing draft changes before our own atomic draft update publishes.
    publish({ phase: "idle", notice: "" });
    scope = "";
    send = false;
    const accepted = ports.chat.acceptVoiceDraft(
      originalScope,
      text,
      false,
      baseline,
    );
    if (!accepted) {
      publish({
        phase: "error",
        notice:
          "The recorded text could not be added. Your draft is unchanged; shorten it or try again.",
      });
      return;
    }
    if (shouldSend) void ports.chat.send(context);
    else
      publish({
        notice: capped
          ? "30-second limit reached. Speech may have been cut off. Review or edit your message, then Send."
          : "Transcript ready. Edit your message or Send.",
      });
  };
  const finish = (submit: boolean) => {
    if (state.phase !== "listening" || !current()) return;
    send = submit && !state.capped;
    void ports.voice.finish();
  };
  return {
    snapshot: () => state,
    active,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    connect() {
      const a = ports.voice.subscribe(voiceChanged),
        b = ports.chat.subscribe(chatChanged);
      return () => {
        a();
        b();
        cancel();
      };
    },
    start() {
      const chat = ports.chat.snapshot();
      if (
        active() ||
        !ports.ready() ||
        !ports.visible() ||
        !chat.open ||
        !chat.scope ||
        chat.access !== "verified" ||
        chat.readiness !== "ready" ||
        chat.busy ||
        chat.pending
      )
        return;
      ports.voice.cancel();
      ports.stopSpeech();
      scope = chat.scope;
      baseline = chat.draft;
      context = ports.context();
      send = false;
      publish({ phase: "permission", notice: "", capped: false });
      void ports.voice.start(scope);
    },
    stop: () => finish(false),
    send: () => finish(true),
    cancel,
    limit(reason: VoiceCaptureEnd = "limit") {
      if (!active()) return;
      if (reason === "device") {
        cancel(
          "The microphone stopped unexpectedly. Your draft is unchanged. Try again or type your message.",
        );
        return;
      }
      send = false;
      publish({ capped: true });
      finish(false);
    },
  };
}
