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
  const speech = useRef<ReturnType<typeof browserDeviceSpeech>>(null),
    checking = useRef<AbortController | null>(null);
  const [ready, setReady] = useState(false),
    [checkingReady, setChecking] = useState(true),
    [speechAvailable, setSpeechAvailable] = useState(false),
    [speaking, setSpeaking] = useState<string | null>(null),
    [notice, setNotice] = useState("");
  const identity = `${state.scope}:${path}`;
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
        void chat.readiness();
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
    return checkReadiness();
  };
  useEffect(() => {
    speech.current = browserDeviceSpeech();
    const update = () => setSpeechAvailable(!!speech.current?.available());
    const stop = () => {
      if (document.hidden) {
        voice.cancel();
        speech.current?.stop();
        setSpeaking(null);
      }
    };
    update();
    window.speechSynthesis?.addEventListener("voiceschanged", update);
    document.addEventListener("visibilitychange", stop);
    return () => {
      checking.current?.abort();
      voice.cancel();
      speech.current?.stop();
      window.speechSynthesis?.removeEventListener("voiceschanged", update);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [voice]);
  useEffect(() => {
    checking.current?.abort();
    voice.cancel();
    speech.current?.stop();
    void checkReadiness();
    return () => checking.current?.abort();
  }, [state.scope, path, voice, checkReadiness]);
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
      void chat.readiness();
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
    ready,
    checkingReady,
    speechAvailable,
    speaking,
    notice,
    reset,
    stopSpeech,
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
      if (checkingReady || active || recording.phase === "review") return;
      stopSpeech();
      setNotice("");
      if (!(await refresh())) {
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
      if (active) return;
      setNotice("");
      setSpeaking(id);
      if (
        !speech.current?.play(
          text,
          () => setSpeaking(null),
          () => {
            setSpeaking(null);
            setNotice(
              "Local playback is unavailable. The reply is still in chat.",
            );
          },
        )
      )
        setSpeaking(null);
    },
  };
}
