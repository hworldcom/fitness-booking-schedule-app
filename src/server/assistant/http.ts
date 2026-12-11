import "server-only";
import { parseAssistantRequest, type AssistantEvent } from "@/domain/assistant";
import {
  AssistantError,
  assistantUntil,
  type AssistantDependencies,
} from "./contracts";
import { prepareAssistantRun } from "./runtime";
import { createMessageTiming } from "./message-timing";
const headers = {
  "cache-control": "private, no-store",
  vary: "Cookie",
  "x-content-type-options": "nosniff",
};
export function assistantResponse(value: unknown, status = 200) {
  return Response.json(value, { status, headers });
}
export async function assistantHttp(
  request: Request,
  origin: string,
  deps: AssistantDependencies,
  pressure: (scope: string) => () => void,
  timeout = 45000,
  timing = createMessageTiming(),
  cleanup?: () => Promise<void>,
) {
  let finalizing: Promise<void> | undefined;
  const finish = (outcome?: string) =>
    (finalizing ??= (async () => {
      if (cleanup) {
        timing.mark("connections-close");
        try {
          await cleanup();
        } catch {
          console.warn("assistant-message-close-failed");
        }
      }
      timing.finish(outcome);
    })());
  if (
    request.headers.get("origin") !== origin ||
    request.headers.get("content-type")?.split(";", 1)[0] !== "application/json"
  ) {
    await finish("invalid");
    return timing.attach(assistantResponse({ state: "invalid" }, 400));
  }
  const abort = new AbortController(),
    signal = AbortSignal.any([
      request.signal,
      abort.signal,
      AbortSignal.timeout(timeout),
    ]);
  let release: (() => void) | undefined;
  try {
    if (!request.body) throw new AssistantError("invalid");
    const reader = request.body.getReader(),
      chunks: Uint8Array[] = [];
    let length = 0;
    const bodySignal = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    try {
      for (;;) {
        const next = await assistantUntil(bodySignal, reader.read());
        if (next.done) break;
        length += next.value.byteLength;
        if (length > 16384) throw new AssistantError("invalid");
        chunks.push(next.value);
      }
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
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
    const input = parseAssistantRequest(value);
    if (!input) throw new AssistantError("invalid");
    timing.mark("http-authorize");
    const prepared = await prepareAssistantRun(input, deps, signal);
    const principal = prepared.principal;
    release = pressure(input.scope);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: AssistantEvent) => {
          timing.event(
            event.type,
            event.type === "error" ? event.code : undefined,
          );
          if (!signal.aborted)
            controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        };
        try {
          await prepared.run(send, timing);
        } finally {
          release?.();
          await finish(signal.aborted ? "cancelled" : undefined);
          try {
            controller.close();
          } catch {}
        }
      },
      cancel() {
        abort.abort();
        release?.();
      },
    });
    return timing.attach(
      new Response(stream, {
        headers: {
          ...headers,
          "content-type": "application/x-ndjson; charset=utf-8",
        },
      }),
    );
  } catch (error) {
    release?.();
    const code = error instanceof AssistantError ? error.code : "unavailable";
    await finish(code);
    return timing.attach(
      assistantResponse(
        { state: code },
        code === "invalid"
          ? 400
          : code === "denied"
            ? 403
            : code === "limit" || code === "budget"
              ? 429
              : 503,
      ),
    );
  }
}
