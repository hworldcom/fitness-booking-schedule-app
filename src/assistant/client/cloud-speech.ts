import { assistantRecord } from "@/domain/assistant";
import { SPEECH_MAX_WAV_BYTES } from "../speech-output";
import { SpeechPlaybackError, type SpeechFailure } from "./reply-speech";
export async function speechReadiness(
  scope: string,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
) {
  const r = await transport("/api/assistant/speech", {
    credentials: "same-origin",
    cache: "no-store",
    headers: { "x-assistant-scope": scope },
    signal,
  });
  if (r.status === 403) throw new SpeechPlaybackError(true);
  const value: unknown = await r.json();
  return (
    r.ok &&
    assistantRecord(value) &&
    value.scope === scope &&
    value.state === "ready"
  );
}
export async function cloudSpeech(
  scope: string,
  text: string,
  id: string,
  parent: AbortSignal,
  transport: typeof fetch = fetch,
) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(65000)]);
  const r = await transport("/api/assistant/speech", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers: {
      "content-type": "application/json",
      "x-assistant-scope": scope,
      "x-assistant-request": id,
    },
    body: JSON.stringify({ text }),
  });
  if (r.status === 403) {
    void r.body?.cancel().catch(() => {});
    throw new SpeechPlaybackError(true);
  }
  if (
    !r.ok ||
    !r.body ||
    r.headers.get("content-type") !== "audio/wav" ||
    r.headers.get("x-assistant-scope") !== scope ||
    r.headers.get("x-assistant-request") !== id
  ) {
    let reason: SpeechFailure = "unavailable";
    if (
      !r.ok &&
      r.headers.get("content-type")?.startsWith("application/json")
    ) {
      const value: unknown = await r.json().catch(() => null);
      if (
        assistantRecord(value) &&
        ["transcript", "incomplete"].includes(String(value.rejection))
      )
        reason = value.rejection as "transcript" | "incomplete";
      else if (
        assistantRecord(value) &&
        ["budget", "limit", "unknown"].includes(String(value.state))
      )
        reason = value.state as "budget" | "limit" | "unknown";
    }
    void r.body?.cancel().catch(() => {});
    throw new SpeechPlaybackError(false, reason);
  }
  const reader = r.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      if (signal.aborted) throw new SpeechPlaybackError();
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > SPEECH_MAX_WAV_BYTES) throw new SpeechPlaybackError();
      chunks.push(next.value);
    }
    if (signal.aborted || size < 46) throw new SpeechPlaybackError();
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    const v = new DataView(bytes.buffer),
      label = (at: number, length: number) =>
        new TextDecoder().decode(bytes.slice(at, at + length));
    if (
      label(0, 4) !== "RIFF" ||
      label(8, 8) !== "WAVEfmt " ||
      label(36, 4) !== "data" ||
      v.getUint32(4, true) !== size - 8 ||
      v.getUint32(16, true) !== 16 ||
      v.getUint16(20, true) !== 1 ||
      v.getUint16(22, true) !== 1 ||
      v.getUint32(24, true) !== 24000 ||
      v.getUint32(28, true) !== 48000 ||
      v.getUint16(32, true) !== 2 ||
      v.getUint16(34, true) !== 16 ||
      v.getUint32(40, true) !== size - 44 ||
      (size - 44) % 2
    )
      throw new SpeechPlaybackError();
    return bytes;
  } finally {
    signal.removeEventListener("abort", cancel);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export type SpeechAudio = Pick<
  HTMLAudioElement,
  "play" | "pause" | "load" | "removeAttribute" | "onended" | "onerror"
>;
export type SpeechPlaybackHandle = { stop(): void; retry(): void };
export type SpeechPlaybackPorts = {
  url(bytes: Uint8Array): string;
  revoke(url: string): void;
  audio(url: string): SpeechAudio;
};
export function playCloudSpeech(
  bytes: Uint8Array,
  started: () => void,
  done: () => void,
  failed: (blocked: boolean) => void,
  ports: SpeechPlaybackPorts = {
    url: (bytes) =>
      URL.createObjectURL(
        new Blob([Uint8Array.from(bytes).buffer], { type: "audio/wav" }),
      ),
    revoke: (url) => URL.revokeObjectURL(url),
    audio: (url) => new Audio(url),
  },
): SpeechPlaybackHandle {
  const url = ports.url(bytes);
  let audio: SpeechAudio;
  try {
    audio = ports.audio(url);
  } catch {
    ports.revoke(url);
    failed(false);
    return { stop() {}, retry() {} };
  }
  let stopped = false,
    attempt = 0,
    timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    attempt++;
    clearTimeout(timer);
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    ports.revoke(url);
  };
  const fatal = () => {
    if (stopped) return;
    stop();
    failed(false);
  };
  audio.onended = () => {
    if (stopped) return;
    stop();
    done();
  };
  audio.onerror = fatal;
  const retry = () => {
    if (stopped) return;
    const current = ++attempt;
    clearTimeout(timer);
    const active = () => !stopped && attempt === current;
    const rejected = (error: unknown) => {
      if (!active()) return;
      clearTimeout(timer);
      if (
        typeof error === "object" &&
        error !== null &&
        "name" in error &&
        error.name === "NotAllowedError"
      )
        failed(true);
      else fatal();
    };
    timer = setTimeout(() => {
      if (active()) fatal();
    }, 15000);
    // Invoke synchronously: a retry must retain the Play button's user gesture.
    try {
      void audio.play().then(() => {
        if (active()) {
          clearTimeout(timer);
          started();
        }
      }, rejected);
    } catch (error) {
      rejected(error);
    }
  };
  retry();
  return { stop, retry };
}
