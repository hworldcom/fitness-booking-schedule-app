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
import type { AssistantChat, ChatState } from "./chat-controller";
import { createAssistantVoice, VoiceError } from "./voice-controller";
import { captureBrowserVoice } from "./browser-voice-capture";
import { transcribeBrowserVoice, voiceReadiness } from "./voice-transport";
import { browserDeviceSpeech } from "./device-speech";
import {
  createReplySpeech,
  SpeechPlaybackError,
  type ReplySpeechMode,
} from "./reply-speech";
import { cloudSpeech, playCloudSpeech, speechReadiness } from "./cloud-speech";

type ConversationConfig = {
  context: AssistantRequest["context"];
  ready: boolean;
  speak: Parameters<typeof createVoiceConversation>[0]["speak"];
  stopSpeech(): void;
};
function createBrowserConversation(chat: AssistantChat) {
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
          if (!signal.aborted) conversation.limit(reason);
        },
        input,
      ),
    transcribe: transcribeBrowserVoice,
  });
  const conversation = createVoiceConversation({
    chat,
    voice,
    context: () => config.context,
    ready: () => config.ready,
    visible: () => !document.hidden,
    speak: (...args) => config.speak(...args),
    stopSpeech: () => config.stopSpeech(),
  });
  return {
    voice,
    conversation,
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
) {
  const [runtime] = useState(() => createBrowserConversation(chat));
  const { voice, conversation } = runtime;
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
              reason === "transcript"
                ? "OpenAI's narration did not match the reply, so it was not played. The device voice could not play either. The reply is still in chat."
                : reason === "incomplete"
                  ? "OpenAI did not finish the narration. The device voice could not play either. The reply is still in chat."
                  : "Audio could not be played through OpenAI or the device voice. The reply is still in chat.",
            );
          failed();
        },
        (reason) =>
          setNotice(
            reason === "transcript"
              ? "OpenAI's narration did not match the reply, so it was not played."
              : reason === "incomplete"
                ? "OpenAI did not finish the narration."
                : "OpenAI speech could not play.",
          ),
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
  useEffect(() => {
    return conversation.connect();
  }, [conversation]);
  const reset = () => {
    checking.current?.abort();
    setChecking(false);
    conversation.end();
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
  }, [voice, conversation]);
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
    conversation,
    async begin() {
      if (voiceChecking || !voiceReady) return;
      setNotice("");
      conversation.start();
    },
    say(id: string, text: string) {
      const current = chat.snapshot();
      if (current.busy || current.pending || !current.scope) return;
      if (session.phase !== "off")
        conversation.pause("Playback selected. Resume to speak again.");
      voice.cancel();
      playReply(id, text);
    },
  };
}
