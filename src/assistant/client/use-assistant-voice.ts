"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { AssistantRequest } from "@/domain/assistant";
import { createVoiceConversation } from "./voice-conversation";
import { createVoiceMessage } from "./voice-message";
import type { AssistantChat, ChatState } from "./chat-controller";
import { createAssistantVoice, VoiceError } from "./voice-controller";
import { captureBrowserVoice } from "./browser-voice-capture";
import { transcribeBrowserVoice, voiceReadiness } from "./voice-transport";
import { browserDeviceSpeech } from "./device-speech";
import {
  createReplySpeech,
  SpeechPlaybackError,
  speechFailureNotice,
  type ReplySpeechMode,
} from "./reply-speech";
import { cloudSpeech, playCloudSpeech, speechReadiness } from "./cloud-speech";

type ConversationConfig = {
  context: AssistantRequest["context"];
  ready: boolean;
  speak: Parameters<typeof createVoiceConversation>[0]["speak"];
  stopSpeech(): void;
};
function createBrowserConversation(chat: AssistantChat, greeting?: string) {
  let config: ConversationConfig = {
    context: "general",
    ready: false,
    speak: (_id, _text, _done, failed) => failed(),
    stopSpeech: () => {},
  };
  const voice = createAssistantVoice({
    capture: (signal, _limit, input) =>
      captureBrowserVoice(
        signal,
        (reason) => {
          if (!signal.aborted) {
            if (message.active()) message.limit(reason);
            else conversation.limit(reason);
          }
        },
        input,
        !message.active(),
      ),
    transcribe: transcribeBrowserVoice,
  });
  const conversation = createVoiceConversation({
    chat,
    voice,
    greeting,
    context: () => config.context,
    ready: () => config.ready,
    visible: () => !document.hidden,
    speak: (...args) => config.speak(...args),
    stopSpeech: () => config.stopSpeech(),
  });
  const message = createVoiceMessage({
    chat,
    voice,
    context: () => config.context,
    ready: () => config.ready,
    visible: () => !document.hidden,
    stopSpeech: () => config.stopSpeech(),
  });
  return {
    voice,
    conversation,
    message,
    configure(value: ConversationConfig) {
      config = value;
    },
  };
}

export function useAssistantVoice(
  chat: AssistantChat,
  state: ChatState,
  path: string,
  context: AssistantRequest["context"],
  greeting?: string,
) {
  const [runtime] = useState(() => createBrowserConversation(chat, greeting));
  const { voice, conversation, message } = runtime;
  const recording = useSyncExternalStore(
    voice.subscribe,
    voice.snapshot,
    voice.snapshot,
  );
  const speech = useRef<ReturnType<typeof createReplySpeech>>(null),
    localSpeech = useRef<ReturnType<typeof browserDeviceSpeech>>(null),
    cloudReady = useRef(false),
    checking = useRef<AbortController | null>(null);
  const [ready, setReady] = useState(false),
    [checkingReady, setChecking] = useState(true),
    [speechAvailable, setSpeechAvailable] = useState(false),
    [speaking, setSpeaking] = useState<string | null>(null),
    [notice, setNotice] = useState("");
  const [speechMode, setSpeechMode] = useState<ReplySpeechMode>("local");
  const identity = `${state.scope}:${path}`;
  const [cloudStatus, setCloudStatus] = useState<{
    identity: string;
    ready: boolean;
  }>({ identity: "", ready: false });
  const cloudAvailable = state.capabilities
    ? !!state.scope && state.capabilities.cloudSpeech
    : cloudStatus.identity === identity && cloudStatus.ready;
  const voiceReady = state.capabilities?.voiceInput ?? ready;
  const voiceChecking = state.capabilities ? false : checkingReady;
  const [previousIdentity, setPreviousIdentity] = useState(identity);
  if (identity !== previousIdentity) {
    setPreviousIdentity(identity);
    setSpeaking(null);
    setReady(false);
    setChecking(true);
  }
  const stopSpeech = () => {
    speech.current?.stop();
    setSpeaking(null);
  };
  const checkReadiness = useCallback(async () => {
    checking.current?.abort();
    const controller = new AbortController();
    checking.current = controller;
    const scope = chat.snapshot().scope;
    if (!scope) return false;
    const configured = chat.snapshot().capabilities;
    if (configured) return configured.voiceInput;
    const current = () =>
      checking.current === controller &&
      !controller.signal.aborted &&
      chat.snapshot().scope === scope;
    let available = false;
    try {
      available = await voiceReadiness(
        scope,
        AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
      );
    } catch (error) {
      if (current() && error instanceof VoiceError && error.code === "denied") {
        voice.cancel();
        speech.current?.stop();
        chat.denyAccess();
        void chat.readiness({ recover: false });
      }
    }
    if (!current()) return false;
    setReady(available);
    setChecking(false);
    return available;
  }, [chat, voice]);
  const refresh = () => {
    if (!chat.snapshot().scope) {
      setReady(false);
      setChecking(false);
      return Promise.resolve(false);
    }
    setChecking(true);
    if (chat.snapshot().capabilities)
      return chat.readiness({ recover: false }).then(() => checkReadiness());
    return checkReadiness();
  };
  const playReply = (
    id: string,
    text: string,
    done = () => {},
    failed = () => {},
  ) => {
    const current = chat.snapshot();
    if (!current.scope || current.busy) {
      failed();
      return;
    }
    setNotice("");
    setSpeaking(id);
    if (!speech.current) {
      setSpeaking(null);
      failed();
      return;
    }
    void speech.current
      .play(
        current.scope,
        text,
        current.capabilities
          ? current.capabilities.cloudSpeech
          : cloudReady.current,
        setSpeechMode,
        () => {
          setSpeaking(null);
          done();
        },
        (denied, reason) => {
          setSpeaking(null);
          if (denied) {
            chat.denyAccess();
            void chat.readiness({ recover: false });
          } else
            setNotice(
              `${speechFailureNotice(reason ?? "unavailable")} The device voice could not play either. You can keep typing.`,
            );
          failed();
        },
        (reason) => setNotice(speechFailureNotice(reason)),
      )
      .then((started) => {
        if (!started) {
          setSpeaking(null);
          failed();
        }
      });
  };
  useEffect(() => {
    runtime.configure({
      context,
      ready: voiceReady && !voiceChecking,
      speak: playReply,
      stopSpeech,
    });
  });
  const session = useSyncExternalStore(
    conversation.subscribe,
    conversation.snapshot,
    conversation.snapshot,
  );
  const messageSession = useSyncExternalStore(
    message.subscribe,
    message.snapshot,
    message.snapshot,
  );
  useEffect(() => {
    return conversation.connect();
  }, [conversation]);
  useEffect(() => message.connect(), [message]);
  const reset = () => {
    checking.current?.abort();
    setChecking(false);
    conversation.end();
    message.cancel();
    voice.cancel();
    stopSpeech();
    setNotice("");
  };
  useEffect(() => {
    localSpeech.current = browserDeviceSpeech();
    speech.current = createReplySpeech({
      cloud: cloudSpeech,
      play: playCloudSpeech,
      local: (text, done, failed, started) =>
        localSpeech.current?.play(text, done, failed, started) ?? false,
      stopLocal: () => localSpeech.current?.stop(),
      id: () => crypto.randomUUID(),
    });
    const update = () => setSpeechAvailable(!!localSpeech.current?.available());
    const stopRecordingWhenHidden = () => {
      // Explicit Read aloud may continue in the background. Microphone input
      // must still be discarded; output has no recording or tool authority.
      if (document.hidden) {
        conversation.hidden();
        message.cancel();
        voice.cancel();
      }
    };
    update();
    window.speechSynthesis?.addEventListener("voiceschanged", update);
    document.addEventListener("visibilitychange", stopRecordingWhenHidden);
    return () => {
      checking.current?.abort();
      voice.cancel();
      speech.current?.stop();
      window.speechSynthesis?.removeEventListener("voiceschanged", update);
      document.removeEventListener("visibilitychange", stopRecordingWhenHidden);
    };
  }, [voice, conversation, message]);
  useEffect(() => {
    const c = new AbortController(),
      scope = state.scope;
    cloudReady.current = false;
    const configured = chat.snapshot().capabilities;
    if (scope && configured) cloudReady.current = configured.cloudSpeech;
    else if (scope)
      void speechReadiness(
        scope,
        AbortSignal.any([c.signal, AbortSignal.timeout(30000)]),
      )
        .then((ready) => {
          if (!c.signal.aborted && chat.snapshot().scope === scope) {
            cloudReady.current = ready;
            setCloudStatus({ identity, ready });
          }
        })
        .catch((error) => {
          if (
            !c.signal.aborted &&
            chat.snapshot().scope === scope &&
            error instanceof SpeechPlaybackError &&
            error.denied
          ) {
            speech.current?.stop();
            chat.denyAccess();
            void chat.readiness({ recover: false });
          }
        });
    return () => {
      c.abort();
      cloudReady.current = false;
      speech.current?.stop();
    };
  }, [state.scope, path, chat, identity, state.capabilities?.cloudSpeech]);
  useEffect(() => {
    checking.current?.abort();
    conversation.end();
    message.cancel();
    voice.cancel();
    speech.current?.stop();
    void checkReadiness();
    return () => checking.current?.abort();
  }, [
    state.scope,
    path,
    voice,
    checkReadiness,
    conversation,
    message,
    state.capabilities?.voiceInput,
  ]);
  useEffect(() => {
    if (state.busy) {
      voice.cancel();
      speech.current?.stop();
    }
  }, [state.busy, voice]);
  useEffect(() => {
    if (recording.errorCode === "denied") {
      voice.cancel();
      speech.current?.stop();
      chat.denyAccess();
      void chat.readiness({ recover: false });
    }
  }, [recording.errorCode, voice, chat]);
  const active = [
    "permission",
    "listening",
    "preparing",
    "transcribing",
  ].includes(recording.phase);
  return {
    recording,
    active,
    ready: voiceReady,
    checkingReady: voiceChecking,
    speechAvailable: speechAvailable || cloudAvailable,
    speaking,
    speechMode,
    cloudAvailable,
    notice,
    reset,
    stopSpeech,
    resumeSpeech: () => speech.current?.resume(),
    refresh,
    session,
    messageSession,
    message,
    conversation,
    async begin() {
      if (
        voiceChecking ||
        !voiceReady ||
        conversation.snapshot().phase !== "off"
      )
        return;
      setNotice("");
      message.cancel();
      conversation.start();
    },
    record() {
      if (voiceChecking || !voiceReady || message.active()) return;
      setNotice("");
      conversation.end();
      message.start();
    },
    say(id: string, text: string) {
      const current = chat.snapshot();
      if (current.busy || current.pending || !current.scope) return;
      if (session.phase !== "off")
        conversation.pause("Playback selected. Resume to speak again.");
      message.cancel();
      voice.cancel();
      playReply(id, text);
    },
  };
}
