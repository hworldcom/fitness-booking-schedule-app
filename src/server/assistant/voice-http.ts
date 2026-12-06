import "server-only";
import { createHash } from "node:crypto";
import { assistantUuid } from "@/domain/assistant";
import { parseVoiceWav, VOICE_MAX_WAV_BYTES } from "@/assistant/voice-audio";
import { AssistantError, assistantUntil } from "./contracts";
import { assistantResponse } from "./http";
import type { VoiceDependencies } from "./voice-contracts";

export async function voiceStatus(deps: VoiceDependencies) {
  try {
    const principal = await deps.authorize();
    return assistantResponse({
      state: await deps.ready(principal),
      scope: principal.scope,
    });
  } catch (error) {
    const denied = error instanceof AssistantError && error.code === "denied";
    return assistantResponse(
      { state: denied ? "denied" : "unavailable" },
      denied ? 403 : 503,
    );
  }
}

export async function voiceHttp(
  request: Request,
  origin: string,
  deps: VoiceDependencies,
  pressure: (scope: string) => () => void,
  timeout = 30000,
) {
  const scope = request.headers.get("x-assistant-scope") ?? "",
    id = request.headers.get("x-assistant-request") ?? "";
  if (
    request.headers.get("origin") !== origin ||
    request.headers.get("content-type") !== "audio/wav" ||
    !/^[a-f0-9]{64}$/.test(scope) ||
    !assistantUuid(id)
  )
    return assistantResponse({ state: "invalid" }, 400);
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(timeout),
  ]);
  let release: (() => void) | undefined,
    operation: string | undefined,
    admitted = false,
    accounted = false;
  try {
    const principal = await assistantUntil(signal, deps.authorize(scope));
    if (principal.scope !== scope) throw new AssistantError("denied");
    release = pressure(scope);
    const state = await assistantUntil(signal, deps.ready(principal));
    if (state !== "ready")
      throw new AssistantError(state === "exhausted" ? "limit" : "unavailable");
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
    const current = await assistantUntil(signal, deps.authorize(scope));
    if (current.scope !== scope) throw new AssistantError("denied");
    operation = deps.operation(current, id);
    // Await admission itself to an unambiguous outcome before provider I/O.
    const reservation = await deps.reserve(
      current,
      operation,
      createHash("sha256").update(bytes).digest("hex"),
      parsed.durationMillis,
    );
    if (reservation !== "admitted")
      throw new AssistantError(
        reservation === "recovered"
          ? "unknown"
          : reservation === "limit"
            ? "limit"
            : "unavailable",
      );
    admitted = true;
    if (signal.aborted) throw new AssistantError("cancelled");
    const result = await assistantUntil(signal, deps.transcribe(bytes, signal));
    // Charge accounting is independent of browser cancellation and access loss.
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
    const verified = await assistantUntil(signal, deps.authorize(scope));
    if (verified.scope !== scope) throw new AssistantError("denied");
    return assistantResponse({
      state: "ready",
      scope,
      requestId: id,
      text: result.text,
    });
  } catch (error) {
    if (admitted && operation && !accounted)
      await deps.settle(operation, null).catch(() => {});
    const code = error instanceof AssistantError ? error.code : "unavailable";
    const state =
      admitted && ["cancelled", "unknown"].includes(code)
        ? "unknown"
        : code === "cancelled"
          ? "unavailable"
          : code;
    return assistantResponse(
      { state },
      state === "invalid"
        ? 400
        : state === "denied"
          ? 403
          : state === "limit"
            ? 429
            : state === "unknown"
              ? 409
              : 503,
    );
  } finally {
    release?.();
  }
}
