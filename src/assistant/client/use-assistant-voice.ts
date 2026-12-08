"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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

export function useAssistantVoice(
  chat: AssistantChat,
  state: ChatState,
  path: string,
) {
  const [voice] = useState(() =>
    createAssistantVoice({
      capture: captureBrowserVoice,
      transcribe: transcribeBrowserVoice,
    }),
  );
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
  const blocked =
    state.busy || !!state.pending || recording.errorCode === "denied";
  const [previousIdentity, setPreviousIdentity] = useState(identity);
  const [previousBlocked, setPreviousBlocked] = useState(blocked);
  if (identity !== previousIdentity) {
    setPreviousIdentity(identity);
    setSpeaking(null);
    setReady(false);
    setChecking(true);
  }
  if (blocked !== previousBlocked) {
    setPreviousBlocked(blocked);
    if (blocked) setSpeaking(null);
  }
  const stopSpeech = () => {
    speech.current?.stop();
    setSpeaking(null);
  };
  const reset = () => {
    checking.current?.abort();
    setChecking(false);
    voice.cancel();
    stopSpeech();
    setNotice("");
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
      if (document.hidden) voice.cancel();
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
  }, [voice]);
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
    voice.cancel();
    speech.current?.stop();
    void checkReadiness();
    return () => checking.current?.abort();
  }, [
    state.scope,
    path,
    voice,
    checkReadiness,
    state.capabilities?.voiceInput,
  ]);
  useEffect(() => {
    if (state.busy || state.pending) {
      voice.cancel();
      speech.current?.stop();
    }
  }, [state.busy, state.pending, voice]);
  useEffect(() => {
    if (recording.errorCode === "denied") {
      voice.cancel();
      speech.current?.stop();
      chat.denyAccess();
      void chat.readiness({ recover: false });
    }
  }, [recording.errorCode, voice, chat]);
  useEffect(() => {
    if (
      recording.phase === "review" &&
      state.scope &&
      chat.acceptVoiceDraft(state.scope, recording.transcript)
    )
      voice.takeTranscript(state.scope);
  }, [
    chat,
    state.scope,
    state.draft,
    state.busy,
    state.pending,
    recording,
    voice,
  ]);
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
    cancel: () => {
      const uploading = voice.snapshot().phase === "transcribing";
      voice.cancel();
      setNotice(
        uploading
          ? "Transcription stopped. Audio may already have been processed; no assistant command was sent."
          : "Recording discarded. Nothing was sent to the assistant.",
      );
    },
    finish: () => voice.finish(),
    edit: (text: string) => voice.edit(text),
    async begin() {
      if (voiceChecking || active || recording.phase === "review") return;
      stopSpeech();
      setNotice("");
      if (!voiceReady) {
        setNotice("Voice is unavailable right now. You can keep typing.");
        return;
      }
      const current = chat.snapshot();
      if (
        !current.scope ||
        current.readiness !== "ready" ||
        current.busy ||
        current.pending ||
        current.draft.trim()
      )
        return;
      await voice.start(current.scope);
    },
    say(id: string, text: string) {
      const current = chat.snapshot();
      if (active || current.busy || current.pending || !current.scope) return;
      setNotice("");
      setSpeaking(id);
      void speech.current?.play(
        current.scope,
        text,
        current.capabilities
          ? current.capabilities.cloudSpeech
          : cloudAvailable && cloudReady.current,
        setSpeechMode,
        () => setSpeaking(null),
        (denied, reason) => {
          setSpeaking(null);
          if (denied) {
            chat.denyAccess();
            void chat.readiness({ recover: false });
            return;
          }
          setNotice(
            reason === "transcript"
              ? "OpenAI's narration did not match the reply, so it was not played. The device voice could not play either. The reply is still in chat."
              : reason === "incomplete"
                ? "OpenAI did not finish the narration. The device voice could not play either. The reply is still in chat."
                : "Audio could not be played through OpenAI or the device voice. The reply is still in chat.",
          );
        },
        (reason) =>
          setNotice(
            reason === "transcript"
              ? "OpenAI's narration did not match the reply, so it was not played."
              : reason === "incomplete"
                ? "OpenAI did not finish the narration."
                : "OpenAI speech could not play.",
          ),
      );
    },
  };
}
