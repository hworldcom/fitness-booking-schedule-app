import "server-only";
import {
  bookingSiteDescriptionLimit,
  parseBookingSiteDescriptionInput,
  type BookingSiteDescriptionInput,
  type BookingSiteDescriptionResult,
} from "@/domain/booking-site-description";
import {
  sessionDescriptionLimit,
  type SessionDescriptionInput,
} from "@/domain/session-description";
import {
  AssistantError,
  assistantUntil,
  type AssistantDependencies,
  type AssistantProvider,
  type AssistantProviderEvent,
} from "@/server/assistant/contracts";
import type { MessageTiming } from "@/server/assistant/message-timing";
import { boundedRequestBody } from "@/server/http/bounded-body";

type DraftDependencies = Pick<
  AssistantDependencies,
  "authorize" | "reserve" | "settle" | "command"
> & { checkBudgetWorker(): Promise<void> };

export async function generateDescriptionDraft(
  {
    requestId,
    ...source
  }: BookingSiteDescriptionInput | SessionDescriptionInput,
  signal: AbortSignal,
  dependencies: DraftDependencies,
  provider: AssistantProvider,
  pressure: (scope: string) => () => void,
  timing?: Pick<MessageTiming, "mark">,
) {
  const sessionFormat = "format" in source ? source.format : null;
  if (signal.aborted) throw new AssistantError("cancelled");
  timing?.mark("runtime-authorize");
  const principal = await assistantUntil(signal, dependencies.authorize());
  const release = pressure(principal.scope);
  try {
    timing?.mark("prepare");
    const prepared = provider.prepare(
      [{ role: "user", text: JSON.stringify(source) }],
      [],
      sessionFormat ? "session-description" : "booking-description",
    );
    if (!prepared.countInput || signal.aborted)
      throw new AssistantError("unavailable");
    // Both calls are read-only. Admission still verifies the worker and policy
    // after the exact input count and a fresh check of the coach's access.
    timing?.mark("input-count");
    const workerReady = dependencies.checkBudgetWorker().then(
      () => true,
      () => false,
    );
    const inputLimit = await assistantUntil(
      signal,
      prepared.countInput(signal),
    );
    if (
      !Number.isSafeInteger(inputLimit) ||
      inputLimit < 1 ||
      inputLimit > prepared.inputLimit
    )
      throw new AssistantError("limit");

    timing?.mark("provider-authorize");
    const authorized = await assistantUntil(
      signal,
      dependencies.authorize(principal.scope),
    );
    if (authorized.scope !== principal.scope)
      throw new AssistantError("denied");
    timing?.mark("worker-readiness");
    if (!(await assistantUntil(signal, workerReady)))
      throw new AssistantError("unavailable");
    const operation = dependencies.command(
      principal,
      requestId,
      sessionFormat ? "session-description" : "booking-site-description",
    );
    if (signal.aborted) throw new AssistantError("cancelled");
    timing?.mark("admission");
    const admission = await assistantUntil(
      signal,
      dependencies.reserve(
        authorized,
        operation,
        { ...prepared, inputLimit },
        provider,
      ),
    );
    if (admission !== "admitted")
      throw new AssistantError(
        admission === "limit"
          ? "budget"
          : admission === "recovered"
            ? "conflict"
            : "unavailable",
      );

    let terminal:
      Extract<AssistantProviderEvent, { type: "complete" }> | undefined;
    let suggestion = "";
    try {
      if (signal.aborted) throw new AssistantError("cancelled");
      timing?.mark("provider");
      const iterator = prepared.stream(signal)[Symbol.asyncIterator]();
      try {
        for (;;) {
          const next = await assistantUntil(signal, iterator.next());
          if (next.done) break;
          if (next.value.type === "complete") {
            terminal = next.value;
            break;
          }
          suggestion += next.value.text;
        }
      } finally {
        void iterator.return?.().catch(() => {});
      }
    } catch {
      // Without a completed response, settlement retains the reservation.
    }
    // Accounting uses the reserved operation even when the editor closes.
    timing?.mark("settlement");
    const settled = await dependencies
      .settle(operation, terminal?.usage ?? null, provider)
      .catch(() => false);
    if (!terminal || !settled) throw new AssistantError("unknown");

    const text = suggestion.trim();
    if (
      !text ||
      text.length >
        (sessionFormat
          ? sessionDescriptionLimit(sessionFormat)
          : bookingSiteDescriptionLimit) ||
      terminal.calls.length
    )
      throw new AssistantError("unavailable");
    if (signal.aborted) throw new AssistantError("cancelled");
    timing?.mark("release-authorize");
    const current = await assistantUntil(
      signal,
      dependencies.authorize(principal.scope),
    );
    if (current.scope !== principal.scope) throw new AssistantError("denied");
    if (signal.aborted) throw new AssistantError("cancelled");
    return text;
  } finally {
    release();
  }
}

export { generateDescriptionDraft as generateBookingSiteDescription };

const headers = {
  "cache-control": "private, no-store",
  vary: "Cookie",
  "x-content-type-options": "nosniff",
};

function reply(result: BookingSiteDescriptionResult, status = 200) {
  return Response.json(result, { status, headers });
}

export async function descriptionDraftHttp<Input>(
  request: Request,
  origin: string | undefined,
  generate: ((input: Input, signal: AbortSignal) => Promise<string>) | null,
  parse: (value: unknown) => Input | null,
  bodyLimit = 8 * 1024,
) {
  if (!origin) return reply({ status: "unavailable" }, 503);
  if (request.headers.get("origin") !== origin)
    return reply({ status: "denied" }, 403);
  if (
    request.headers.get("content-type")?.split(";", 1)[0] !== "application/json"
  )
    return reply({ status: "invalid" }, 400);

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30000)]);
  const bytes = await boundedRequestBody(
    request,
    bodyLimit,
    AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  );
  if (!bytes?.length) return reply({ status: "invalid" }, 400);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return reply({ status: "invalid" }, 400);
  }
  const input = parse(value);
  if (!input) return reply({ status: "invalid" }, 400);
  if (!generate) return reply({ status: "disabled" }, 503);

  try {
    const description = await generate(input, signal);
    return reply({ status: "ready", description });
  } catch (error) {
    switch (error instanceof AssistantError ? error.code : "unavailable") {
      case "denied":
        return reply({ status: "denied" }, 403);
      case "budget":
        return reply({ status: "budget" }, 429);
      case "limit":
        return reply({ status: "limit" }, 429);
      case "conflict":
        return reply({ status: "conflict" }, 409);
      default:
        return reply({ status: "unavailable" }, 503);
    }
  }
}

export function bookingSiteDescriptionHttp(
  request: Request,
  origin: string | undefined,
  generate:
    | ((
        input: BookingSiteDescriptionInput,
        signal: AbortSignal,
      ) => Promise<string>)
    | null,
) {
  return descriptionDraftHttp(
    request,
    origin,
    generate,
    parseBookingSiteDescriptionInput,
  );
}
