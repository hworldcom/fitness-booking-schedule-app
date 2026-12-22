import "server-only";
import { createHash } from "node:crypto";
import { assistantUuid } from "@/domain/assistant";
import { parseVoiceWav, VOICE_MAX_WAV_BYTES } from "@/assistant/voice-audio";
import { AssistantError, assistantUntil } from "./contracts";
import { assistantResponse } from "./http";
import type { VoiceDependencies } from "./voice-contracts";
import { createSpeechTiming } from "./speech-timing";

export async function voiceStatus(
  deps: VoiceDependencies,
  timing = createSpeechTiming("voice-status"),
  scope?: string,
) {
  let outcome = "unavailable";
  try {
    const principal = await deps.authorize(scope);
    timing.mark("readiness");
    outcome = await deps.ready(principal);
    return timing.attach(
      assistantResponse({
        state: outcome,
        scope: principal.scope,
      }),
    );
  } catch (error) {
    const denied = error instanceof AssistantError && error.code === "denied";
    outcome = denied ? "denied" : "unavailable";
    return timing.attach(
      assistantResponse(
        { state: denied ? "denied" : "unavailable" },
        denied ? 403 : 503,
      ),
    );
  } finally {
    timing.report(outcome);
  }
}

export async function voiceHttp(
  request: Request,
  origin: string,
  deps: VoiceDependencies,
  pressure: (scope: string) => () => void,
  timeout = 30000,
  timing = createSpeechTiming("transcription"),
) {
  const scope = request.headers.get("x-assistant-scope") ?? "",
    id = request.headers.get("x-assistant-request") ?? "";
  if (
    request.headers.get("origin") !== origin ||
    request.headers.get("content-type") !== "audio/wav" ||
    !/^[a-f0-9]{64}$/.test(scope) ||
    !assistantUuid(id)
  ) {
    timing.report("invalid");
    return assistantResponse({ state: "invalid" }, 400);
  }
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(timeout),
  ]);
  let release: (() => void) | undefined,
    operation: string | undefined,
    admitted = false,
    accounted = false,
    outcome = "unavailable";
  try {
    timing.mark("body");
    const declared = request.headers.get("content-length");
    if (
      !request.body ||
      (declared &&
        (!/^\d+$/.test(declared) || Number(declared) > VOICE_MAX_WAV_BYTES))
    )
      throw new AssistantError("invalid");
    const bodySignal = AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      reader = request.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const next = await assistantUntil(bodySignal, reader.read());
        if (next.done) break;
        size += next.value.byteLength;
        if (size > VOICE_MAX_WAV_BYTES) throw new AssistantError("invalid");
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
    const parsed = parseVoiceWav(bytes);
    if (!parsed) throw new AssistantError("invalid");
    timing.mark("authorize");
    const principal = await assistantUntil(signal, deps.authorize(scope));
    if (principal.scope !== scope) throw new AssistantError("denied");
    release = pressure(scope);
    timing.mark("readiness");
    const state = await assistantUntil(signal, deps.ready(principal));
    if (state !== "ready")
      throw new AssistantError(
        state === "exhausted" ? "budget" : "unavailable",
      );
    operation = deps.operation(principal, id);
    // Await admission itself to an unambiguous outcome before provider I/O.
    timing.mark("admission");
    const reservation = await deps.reserve(
      principal,
      operation,
      createHash("sha256").update(bytes).digest("hex"),
      parsed.durationMillis,
    );
    if (reservation !== "admitted")
      throw new AssistantError(
        reservation === "recovered"
          ? "unknown"
          : reservation === "limit"
            ? "budget"
            : "unavailable",
      );
    admitted = true;
    if (signal.aborted) throw new AssistantError("cancelled");
    timing.mark("transcription");
    const result = await assistantUntil(signal, deps.transcribe(bytes, signal));
    // Charge accounting is independent of browser cancellation and access loss.
    timing.mark("settlement");
    await deps.settle(operation, result.usage);
    accounted = true;
    if (result.usage && result.usage.seconds > 60)
      throw new AssistantError("unavailable");
    if (
      typeof result.text !== "string" ||
      !result.text.trim() ||
      result.text.length > 4000 ||
      new TextEncoder().encode(result.text).length > 12000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result.text)
    )
      throw new AssistantError("invalid");
    if (signal.aborted) throw new AssistantError("cancelled");
    timing.mark("authorize-before-transcript");
    const verified = await assistantUntil(signal, deps.revalidate(principal));
    if (verified.scope !== scope) throw new AssistantError("denied");
    outcome = "ready";
    return timing.attach(
      assistantResponse({
        state: "ready",
        scope,
        requestId: id,
        text: result.text,
      }),
    );
  } catch (error) {
    if (admitted && operation && !accounted) {
      timing.mark("settlement-recovery");
      await deps.settle(operation, null).catch(() => {});
    }
    const code = error instanceof AssistantError ? error.code : "unavailable";
    const state =
      admitted && ["cancelled", "unknown"].includes(code)
        ? "unknown"
        : code === "cancelled"
          ? "unavailable"
          : code;
    outcome = state;
    return timing.attach(
      assistantResponse(
        { state },
        state === "invalid"
          ? 400
          : state === "denied"
            ? 403
            : state === "limit" || state === "budget"
              ? 429
              : state === "unknown"
                ? 409
                : 503,
      ),
    );
  } finally {
    release?.();
    timing.report(outcome);
  }
}
