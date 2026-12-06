import { assistantRecord } from "@/domain/assistant";
import { SPEECH_MAX_WAV_BYTES } from "../speech-output";
import { SpeechPlaybackError } from "./reply-speech";
export async function speechReadiness(
  scope: string,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
) {
  const r = await transport("/api/assistant/speech", {
    credentials: "same-origin",
    cache: "no-store",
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
  const signal = AbortSignal.any([parent, AbortSignal.timeout(40000)]);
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
    void r.body?.cancel().catch(() => {});
    throw new SpeechPlaybackError();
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
export function playCloudSpeech(
  bytes: Uint8Array,
  done: () => void,
  failed: () => void,
) {
  const url = URL.createObjectURL(
      new Blob([Uint8Array.from(bytes).buffer], { type: "audio/wav" }),
    ),
    audio = new Audio(url);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    URL.revokeObjectURL(url);
  };
  audio.onended = () => {
    stop();
    done();
  };
  audio.onerror = () => {
    stop();
    failed();
  };
  void audio.play().catch(() => {
    if (!stopped) {
      stop();
      failed();
    }
  });
  return stop;
}
