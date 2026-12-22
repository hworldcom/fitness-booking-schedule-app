import "server-only";
import { createHash } from "node:crypto";
import { assistantUuid } from "@/domain/assistant";
import {
  validSpeechText,
  SPEECH_MAX_WAV_BYTES,
} from "@/assistant/speech-output";
import { assistantRecord } from "@/domain/assistant";
import { AssistantError, assistantUntil } from "./contracts";
import { assistantResponse } from "./http";
import {
  SpeechSynthesisError,
  type SpeechDependencies,
} from "./speech-contracts";
import { createSpeechTiming } from "./speech-timing";

export async function speechStatus(
  deps: SpeechDependencies,
  timing = createSpeechTiming("status"),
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

export async function speechHttp(
  request: Request,
  origin: string,
  deps: SpeechDependencies,
  pressure: (scope: string) => () => void,
  timeout = 60000,
  timing = createSpeechTiming("synthesis"),
) {
  const scope = request.headers.get("x-assistant-scope") ?? "",
    id = request.headers.get("x-assistant-request") ?? "";
  if (
    request.headers.get("origin") !== origin ||
    request.headers.get("content-type") !== "application/json" ||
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
    accounted = false,
    stage = "authorize",
    rejection: string | undefined,
    outcome = "unavailable";
  const mark = (next: Parameters<typeof timing.mark>[0]) => {
    stage = next;
    timing.mark(next);
  };
  try {
    mark("body");
    const declared = request.headers.get("content-length");
    if (
      !request.body ||
      (declared && (!/^\d+$/.test(declared) || Number(declared) > 16384))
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
        if (size > 16384) throw new AssistantError("invalid");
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
      Object.keys(value).length !== 1 ||
      !validSpeechText(value.text)
    )
      throw new AssistantError("invalid");
    const text = value.text;
    mark("authorize");
    const principal = await assistantUntil(signal, deps.authorize(scope));
    if (principal.scope !== scope) throw new AssistantError("denied");
    release = pressure(scope);
    mark("readiness");
    const state = await assistantUntil(signal, deps.ready(principal));
    if (state !== "ready")
      throw new AssistantError(
        state === "exhausted" ? "budget" : "unavailable",
      );
    operation = deps.operation(principal, id);
    // Await admission itself to an unambiguous outcome before provider I/O.
    mark("admission");
    const reservation = await deps.reserve(
      principal,
      operation,
      createHash("sha256").update(bytes).digest("hex"),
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
    mark("generation");
    const result = await assistantUntil(signal, deps.synthesize(text, signal));
    rejection = ["incomplete", "usage", "audio", "transcript"].find(
      (value) => value === result.rejection,
    );
    // Charge accounting is independent of browser cancellation and access loss.
    mark("settlement");
    const settled = await deps.settle(operation, result.usage);
    accounted = true;
    if (
      settled !== "settled" ||
      !result.audio ||
      result.audio.length > SPEECH_MAX_WAV_BYTES
    )
      throw new AssistantError("unavailable");
    if (signal.aborted) throw new AssistantError("cancelled");
    mark("authorize-before-playback");
    const verified = await assistantUntil(signal, deps.revalidate(principal));
    if (verified.scope !== scope) throw new AssistantError("denied");
    outcome = "ready";
    return timing.attach(
      new Response(Uint8Array.from(result.audio).buffer, {
        headers: {
          "content-type": "audio/wav",
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
          "x-assistant-scope": scope,
          "x-assistant-request": id,
          "content-length": String(result.audio.length),
        },
      }),
    );
  } catch (error) {
    if (error instanceof SpeechSynthesisError) rejection = error.reason;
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
    // Fixed categories only: never log narration, audio, identifiers or errors.
    console.warn("assistant-speech-failure", {
      state,
      stage,
      ...(rejection ? { rejection } : {}),
    });
    return timing.attach(
      assistantResponse(
        {
          state,
          ...(state === "unavailable" || state === "unknown"
            ? { stage, ...(rejection ? { rejection } : {}) }
            : {}),
        },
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
