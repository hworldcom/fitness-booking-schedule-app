import { assistantRecord } from "@/domain/assistant";
import type { AssistantRequest } from "@/domain/assistant";
import { spokenAssistantReply } from "../spoken-reply";
import {
  assistantAddressMapPoint,
  type AssistantChat,
  type ChatState,
} from "./chat-controller";
import type { createAssistantVoice, VoiceInput } from "./voice-controller";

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
}>;

// Signal detection is deliberately conservative. It is not speech recognition:
// noise can keep the turn open, but quiet/unavailable/overlong input never sends.
export function createTurnEndpoint() {
  let previous = 0,
    audible = 0,
    lastSound = 0,
    unavailable: number | null = null;
  return (input: VoiceInput): "finish" | "quiet" | "meter" | "limit" | null => {
    const now = input.elapsedMillis;
    if (!Number.isFinite(now) || now < previous) return "meter";
    const delta = Math.min(200, now - previous);
    previous = now;
    if (now >= 30000) return "limit";
    if (input.level === null || !Number.isFinite(input.level)) {
      unavailable ??= now;
      return now - unavailable >= 2500 ? "meter" : null;
    }
    unavailable = null;
    if (input.level > 0.04) {
      audible += delta;
      lastSound = now;
    }
    if (audible >= 200 && now >= 500 && now - lastSound >= 1600)
      return "finish";
    return now >= 8000 && audible < 200 ? "quiet" : null;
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
  let endpoint = createTurnEndpoint();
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
    publish({ phase: "paused", muted, notice });
    ports.voice.cancel();
  };
  const end = () => {
    const wasOn = state.phase !== "off";
    generation++;
    waiting = false;
    scope = "";
    publish({
      phase: "off",
      muted: false,
      transcript: "",
      notice: wasOn
        ? "Conversation ended. A submitted request may still finish in chat."
        : "",
    });
    ports.voice.cancel();
    ports.stopSpeech();
  };
  const listen = () => {
    const chat = ports.chat.snapshot();
    if (!current()) {
      end();
      return;
    }
    if (!ports.visible()) {
      pause(
        "Microphone paused while this tab is hidden. Choose Resume when you return.",
      );
      return;
    }
    if (state.muted) {
      pause("Microphone muted. Unmute when you’re ready.");
      return;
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
      return;
    }
    endpoint = createTurnEndpoint();
    proposal = voiceProposal(chat);
    publish({
      phase: "permission",
      notice: "Waiting for microphone permission.",
    });
    void ports.voice.start(scope);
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
    publish({ phase: "speaking", notice: "Preparing the spoken reply…" });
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
      publish({ phase: "thinking", notice: "Thinking…" });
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
      pause(voice.notice);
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
            ? "Listening. Pause when you’ve finished speaking."
            : voice.phase === "transcribing"
              ? "Transcribing your message…"
              : "Preparing your message…",
      });
    if (voice.phase === "listening" && voice.input) {
      const result = endpoint(voice.input);
      if (result === "finish") void ports.voice.finish();
      else if (result)
        pause(
          result === "quiet"
            ? "No speech detected. Resume to try again, or use typing. Nothing was sent."
            : result === "limit"
              ? "That turn reached 30 seconds and was discarded. Resume with a shorter request, or use typing."
              : "Pause detection is unavailable. Resume to try again, or use typing. Nothing was sent.",
        );
    }
    if (voice.phase !== "review") return;
    const text = ports.voice.takeTranscript(scope);
    if (!text || !current() || !ports.visible()) {
      pause("Input paused. Resume when you’re ready.");
      return;
    }
    publish({ transcript: text });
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
      listen();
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
    limit() {
      pause(
        "That turn reached 30 seconds or the microphone stopped. Nothing from this turn was sent. Resume with a shorter request or use typing.",
      );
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
