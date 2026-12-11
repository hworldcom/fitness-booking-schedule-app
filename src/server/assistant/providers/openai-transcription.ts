import "server-only";
import { createHash } from "node:crypto";
import { AssistantError, assistantUntil } from "../contracts";
import { assistantRecord } from "@/domain/assistant";
import type { Transcription } from "../voice-contracts";

// Current recorded-file API; deliberately no provider files, stored sessions,
// prompt/context upload, redirect, SDK retry or model fallback.
export function openAITranscription(
  key: string,
  transport: typeof fetch = fetch,
) {
  return async (
    audio: Uint8Array,
    parent: AbortSignal,
  ): Promise<Transcription> => {
    const signal = AbortSignal.any([parent, AbortSignal.timeout(20000)]);
    const form = new FormData();
    form.set("model", "gpt-transcribe");
    form.set(
      "file",
      new Blob([Uint8Array.from(audio).buffer], { type: "audio/wav" }),
      "recording.wav",
    );
    let response: Response;
    try {
      response = await transport(
        "https://api.openai.com/v1/audio/transcriptions",
        {
          method: "POST",
          headers: { authorization: `Bearer ${key}` },
          body: form,
          signal,
          redirect: "error",
          cache: "no-store",
        },
      );
    } catch {
      throw new AssistantError(signal.aborted ? "cancelled" : "unavailable");
    }
    if (
      !response.ok ||
      !response.body ||
      !response.headers.get("content-type")?.startsWith("application/json")
    ) {
      void response.body?.cancel().catch(() => {});
      throw new AssistantError("unavailable");
    }
    const reader = response.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const next = await assistantUntil(signal, reader.read());
        if (next.done) break;
        size += next.value.byteLength;
        if (size > 32768) throw new AssistantError("limit");
        chunks.push(next.value);
      }
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    let value: unknown;
    try {
      value = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
    } catch {
      throw new AssistantError("invalid");
    }
    if (
      !assistantRecord(value) ||
      typeof value.text !== "string" ||
      value.text.length > 4000 ||
      new TextEncoder().encode(value.text).length > 12000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value.text)
    )
      throw new AssistantError("invalid");
    const reference = response.headers.get("x-request-id"),
      usage = value.usage;
    return {
      text: value.text.trim(),
      usage:
        reference &&
        /^[A-Za-z0-9._:-]{1,120}$/.test(reference) &&
        assistantRecord(usage) &&
        usage.type === "duration" &&
        typeof usage.seconds === "number" &&
        Number.isFinite(usage.seconds) &&
        usage.seconds > 0
          ? {
              reference: createHash("sha256").update(reference).digest("hex"),
              seconds: usage.seconds,
            }
          : null,
    };
  };
}
