import { assistantRecord } from "@/domain/assistant";
import type { AssistantRequest } from "@/domain/assistant";
import { spokenAssistantReply } from "../spoken-reply";
import { VOICE_GREETING, VOICE_NO_SPEECH } from "../voice-prompts";
import {
  assistantAddressMapPoint,
  type AssistantChat,
  type ChatState,
} from "./chat-controller";
import type {
  createAssistantVoice,
  VoiceInput,
  VoiceCaptureEnd,
} from "./voice-controller";

export type ConversationPhase =
  | "off"
  | "permission"
  | "listening"
  | "preparing"
  | "transcribing"
  | "thinking"
  | "speaking"
  | "paused";
export type VoiceConversationState = Readonly<{
  phase: ConversationPhase;
  muted: boolean;
  notice: string;
  transcript: string;
  prompt?: "greeting" | "no-speech";
}>;

// Only fresh speech probabilities can end a turn automatically. Level is
// visualization, never evidence of speech (a noisy room need not become quiet).
export function createTurnEndpoint() {
  let previous = 0,
    spoken = 0,
    lastSpeech = 0;
  return (input: VoiceInput): "finish" | "quiet" | "limit" | null => {
    const now = input.elapsedMillis;
    if (!Number.isFinite(now) || now < previous) return null;
    const delta = Math.min(200, now - previous);
    previous = now;
    if (now >= 30000) return "limit";
    if (
      input.detector !== "ready" ||
      input.speech == null ||
      !Number.isFinite(input.speech)
    )
      return null;
    if (input.speech >= 0.6) spoken += delta;
    if (input.speech >= 0.35) lastSpeech = now;
    if (spoken >= 200 && now >= 500 && now - lastSpeech >= 1600)
      return "finish";
    return now >= 8000 && spoken < 200 ? "quiet" : null;
  };
}

const lastReply = (state: ChatState) =>
  state.items.findLast((i) => i.role === "assistant");
const replyKey = (state: ChatState) => JSON.stringify(lastReply(state) ?? null);
const taskKey = (state: ChatState) =>
  JSON.stringify([
    state.scope,
    state.items.findLast((i) => i.role === "user")?.id,
    lastReply(state)?.id,
  ]);
function voiceProposal(state: ChatState) {
  const proposal = state.pending;
  if (
    !proposal?.operationId ||
    proposal.state !== "needs-input" ||
    !assistantRecord(proposal.data) ||
    proposal.data.applyMode !== "review" ||
    proposal.data.mapPoint ||
    assistantAddressMapPoint(proposal.data.message ?? proposal.data.summary) ||
    !lastReply(state)?.results.some(
      (r) =>
        r.operationId === proposal.operationId && r.state === "needs-input",
    )
  )
    return null;
  return JSON.stringify([taskKey(state), proposal]);
}
const explicitApply = (text: string) =>
  /^\s*(?:please\s+)?apply (?:that|this change)[.!]?\s*$/i.test(text);

type ConversationPorts = {
  voice: ReturnType<typeof createAssistantVoice>;
  chat: AssistantChat;
  context(): AssistantRequest["context"];
  visible(): boolean;
  ready(): boolean;
  greeting?: string;
  speak(id: string, text: string, done: () => void, failed: () => void): void;
  stopSpeech(): void;
};

// This controller only coordinates existing ports. A transcript/voice proposal
// is never a grant: canonical Apply and every Send retain their server checks.
export function createVoiceConversation(ports: ConversationPorts) {
  let state: VoiceConversationState = {
    phase: "off",
    muted: false,
    notice: "",
    transcript: "",
  };
  let scope = "",
    generation = 0,
    waiting = false,
    beforeReply = "",
    proposal: string | null = null;
  let endpoint = createTurnEndpoint(),
    holdForReview = false;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<VoiceConversationState>) => {
    if (
      Object.entries(patch).every(
        ([key, value]) => state[key as keyof VoiceConversationState] === value,
      )
    )
      return;
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
  };
  const current = () => {
    const chat = ports.chat.snapshot();
    return chat.open && chat.scope === scope && chat.access === "verified";
  };
  const pause = (
    notice = "Conversation paused. Resume when you’re ready.",
    muted = state.muted,
  ) => {
    if (state.phase === "off") return;
    generation++;
    waiting = false;
    publish({ phase: "paused", muted, notice, prompt: undefined });
    ports.voice.cancel();
  };
  const end = () => {
    const wasOn = state.phase !== "off";
    generation++;
    waiting = false;
    scope = "";
    publish({
      phase: "off",
      prompt: undefined,
      muted: false,
      transcript: "",
      notice: wasOn
        ? "Conversation ended. A submitted request may still finish in chat."
        : "",
    });
    ports.voice.cancel();
    ports.stopSpeech();
  };
  const canListen = () => {
    const chat = ports.chat.snapshot();
    if (!current()) {
      end();
      return false;
    }
    if (!ports.visible()) {
      pause(
        "Microphone paused while this tab is hidden. Choose Resume when you return.",
      );
      return false;
    }
    if (state.muted) {
      pause("Microphone muted. Unmute when you’re ready.");
      return false;
    }
    if (
      !ports.ready() ||
      chat.readiness !== "ready" ||
      chat.busy ||
      chat.draft.trim() ||
      (chat.pending && !voiceProposal(chat))
    ) {
      pause(
        chat.pending
          ? "Resolve the pending change in chat before continuing."
          : "Use typing or check availability, then Resume.",
      );
      return false;
    }
    return true;
  };
  const listen = () => {
    if (!canListen()) return;
    const chat = ports.chat.snapshot();
    endpoint = createTurnEndpoint();
    holdForReview = false;
    proposal = voiceProposal(chat);
    publish({
      phase: "permission",
      notice: "Waiting for microphone permission.",
      prompt: undefined,
    });
    void ports.voice.start(scope);
  };
  const prompt = (kind: "greeting" | "no-speech") => {
    if (!current()) return;
    const epoch = ++generation;
    const text =
      kind === "greeting"
        ? (ports.greeting ?? VOICE_GREETING)
        : VOICE_NO_SPEECH;
    let completed = false;
    publish({ phase: "speaking", prompt: kind, notice: text, transcript: "" });
    ports.voice.cancel();
    const complete = () => {
      if (
        completed ||
        epoch !== generation ||
        !current() ||
        state.phase !== "speaking" ||
        state.prompt !== kind
      )
        return;
      completed = true;
      if (kind === "greeting") listen();
      else pause(`${text} Choose Resume when you’re ready.`);
    };
    // Fixed UI cues are never model advice or domain results. Failed cue audio
    // cannot prevent typing or the explicit Start's requested new capture.
    ports.speak(`voice-prompt:${kind}:${epoch}`, text, complete, complete);
  };
  const response = () => {
    waiting = false;
    const chat = ports.chat.snapshot(),
      item = lastReply(chat);
    if (!current()) {
      end();
      return;
    }
    if (
      !chat.replyComplete ||
      !item ||
      replyKey(chat) === beforeReply ||
      (!item.text.trim() && !item.results.length) ||
      chat.draft.trim()
    ) {
      pause(
        chat.notice ||
          "The reply did not complete. Your message is in chat; it will not be sent again automatically.",
      );
      return;
    }
    const text = spokenAssistantReply(item, { concise: true });
    if (!text) {
      pause("The reply is in chat. Resume when you’re ready.");
      return;
    }
    const epoch = generation;
    publish({
      phase: "speaking",
      prompt: undefined,
      notice: "Preparing the spoken reply…",
    });
    ports.speak(
      item.id,
      text,
      () => {
        if (epoch !== generation || state.phase === "off") return;
        if (chat.pending && !voiceProposal(ports.chat.snapshot()))
          pause(
            "Check the pending change’s outcome in chat before continuing.",
          );
        else listen();
      },
      () => {
        if (epoch === generation)
          pause(
            "Audio could not finish. The reply is in chat. Resume or use typing.",
          );
      },
    );
  };
  const chatChanged = () => {
    if (state.phase === "off") return;
    if (!current()) {
      end();
      return;
    }
    const chat = ports.chat.snapshot();
    if (chat.busy && !waiting && state.phase !== "paused") {
      beforeReply = replyKey(chat);
      waiting = true;
      publish({ phase: "thinking", prompt: undefined, notice: "Thinking…" });
      ports.voice.cancel();
      ports.stopSpeech();
    } else if (!chat.busy && waiting) response();
  };
  const voiceChanged = () => {
    if (state.phase === "off" || state.phase === "paused" || waiting) return;
    const voice = ports.voice.snapshot();
    if (voice.phase === "error") {
      if (voice.errorCode === "denied") {
        ports.chat.denyAccess();
        void ports.chat.readiness({ recover: false });
        return;
      }
      if (["invalid", "too-short"].includes(voice.errorCode ?? ""))
        prompt("no-speech");
      else pause(voice.notice);
      return;
    }
    if (
      ["permission", "listening", "preparing", "transcribing"].includes(
        voice.phase,
      )
    )
      publish({
        phase: voice.phase as ConversationPhase,
        notice:
          voice.phase === "listening"
            ? voice.input?.detector === "manual"
              ? "Automatic speech detection is unavailable. Use Send now when you finish."
              : "Listening. Pause after speaking, or choose Send now."
            : voice.phase === "transcribing"
              ? holdForReview
                ? "Transcribing the capped recording for review. Nothing will be sent automatically."
                : "Transcribing your message…"
              : voice.phase === "permission"
                ? voice.input?.detector === "loading"
                  ? "Preparing speech detection on this device. The microphone is off."
                  : "Waiting for microphone permission."
                : "Preparing your message…",
      });
    if (voice.phase === "listening" && voice.input) {
      const result = endpoint(voice.input);
      if (result === "finish") void ports.voice.finish();
      else if (result === "limit") {
        holdForReview = true;
        void ports.voice.finish();
      } else if (result === "quiet") prompt("no-speech");
    }
    if (voice.phase !== "review") return;
    const text = ports.voice.takeTranscript(scope);
    if (!text || !current() || !ports.visible()) {
      pause("Input paused. Resume when you’re ready.");
      return;
    }
    publish({ transcript: text });
    if (holdForReview) {
      const staged = ports.chat.acceptVoiceDraft(scope, text, true);
      if (!staged) {
        pause(
          "The 30-second capture is shown above. Resolve availability or any existing draft before using the captured text.",
        );
        return;
      }
      pause(
        "The 30-second limit was reached. Speech may have been cut off. Review or edit the captured text below, then Send. Nothing was sent to the assistant.",
      );
      return;
    }
    const chat = ports.chat.snapshot();
    beforeReply = replyKey(chat);
    if (explicitApply(text)) {
      if (!proposal || proposal !== voiceProposal(chat)) {
        pause(
          "There is no unchanged voice-confirmable proposal. Review the change and use Apply in chat.",
        );
        return;
      }
      waiting = true;
      publish({ phase: "thinking", notice: "Applying the reviewed change…" });
      void ports.chat.action("apply", chat.pending!.operationId!);
    } else if (ports.chat.acceptVoiceDraft(scope, text)) {
      waiting = true;
      publish({ phase: "thinking", notice: "Thinking…" });
      void ports.chat.send(ports.context());
    } else {
      pause(
        chat.pending
          ? "A change is pending. Review it in chat; nothing else was submitted."
          : "Your draft is still in chat. Use typing to continue.",
      );
    }
  };
  return {
    snapshot: () => state,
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
        end();
      };
    },
    start() {
      if (state.phase !== "off") return;
      const chat = ports.chat.snapshot();
      if (!chat.scope || chat.busy || !chat.open || chat.access !== "verified")
        return;
      scope = chat.scope;
      generation++;
      ports.stopSpeech();
      publish({ phase: "permission", notice: "Opening microphone…" });
      if (canListen()) prompt("greeting");
    },
    resume() {
      if (state.phase !== "paused") return;
      generation++;
      ports.stopSpeech();
      publish({ muted: false });
      listen();
    },
    pause,
    mute() {
      pause("Microphone muted. Unmute when you’re ready.", true);
    },
    hidden() {
      if (state.phase !== "off")
        pause(
          "Microphone paused while this tab is hidden. Choose Resume when you return.",
        );
    },
    sendNow() {
      if (state.phase === "listening") void ports.voice.finish();
    },
    sendReviewed() {
      const chat = ports.chat.snapshot();
      if (
        !current() ||
        state.phase !== "paused" ||
        chat.busy ||
        chat.draftChannel !== "voice" ||
        !chat.draft.trim()
      )
        return;
      beforeReply = replyKey(chat);
      waiting = true;
      publish({ phase: "thinking", notice: "Sending the reviewed message…" });
      void ports.chat.send(ports.context());
    },
    limit(reason: VoiceCaptureEnd = "limit") {
      if (state.phase !== "listening") return;
      if (reason === "device") {
        pause(
          "The microphone stopped unexpectedly. No message was sent. Check your input, then Resume or type.",
        );
        return;
      }
      holdForReview = true;
      void ports.voice.finish();
    },
    typing() {
      if (state.phase === "off" || state.phase === "paused") return;
      ports.stopSpeech();
      pause("Using typing. Resume to speak again.");
    },
    interrupt() {
      if (state.phase !== "speaking") return;
      generation++;
      ports.stopSpeech();
      listen();
    },
    stopPlayback() {
      ports.stopSpeech();
      pause("Playback stopped. Resume to speak, or use typing.");
    },
    end,
  };
}
