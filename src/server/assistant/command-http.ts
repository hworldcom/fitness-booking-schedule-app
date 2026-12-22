import "server-only";
import {
  assistantKeys,
  assistantRecord,
  assistantUuid,
  type AssistantToolResult,
} from "@/domain/assistant";
import {
  AssistantError,
  assistantUntil,
  type AssistantDependencies,
  type AssistantPrincipal,
} from "./contracts";
import { assistantResponse } from "./http";
import { stageOneCommand } from "./stage-one";
type CommandPort = typeof stageOneCommand;
export async function assistantCommandHttp(
  request: Request,
  origin: string,
  authorize: AssistantDependencies["authorize"],
  command: CommandPort = stageOneCommand,
  committed: (
    principal: AssistantPrincipal,
    result: AssistantToolResult,
  ) => Promise<void> = async () => {},
) {
  try {
    if (!["GET", "POST"].includes(request.method))
      return assistantResponse({ state: "invalid" }, 405);
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(15000),
    ]);
    let scope: string,
      operation: string | undefined,
      action: "verify" | "execute" | "discard" | "ack" | "pending";
    if (request.method === "GET") {
      const url = new URL(request.url);
      if (
        url.searchParams.getAll("scope").length !== 1 ||
        [...url.searchParams.keys()].some((k) => k !== "scope")
      )
        throw new AssistantError("invalid");
      scope = url.searchParams.get("scope") ?? "";
      action = "pending";
    } else {
      if (
        request.headers.get("origin") !== origin ||
        request.headers.get("content-type")?.split(";", 1)[0] !==
          "application/json" ||
        !request.body
      )
        throw new AssistantError("invalid");
      const reader = request.body.getReader(),
        chunks: Uint8Array[] = [],
        bodySignal = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
      let size = 0;
      try {
        for (;;) {
          const next = await assistantUntil(bodySignal, reader.read());
          if (next.done) break;
          size += next.value.byteLength;
          if (size > 4096) throw new AssistantError("invalid");
          chunks.push(next.value);
        }
      } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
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
        !assistantKeys(value, ["scope", "operationId", "action"]) ||
        typeof value.scope !== "string" ||
        !assistantUuid(value.operationId) ||
        !["apply", "verify", "discard", "ack"].includes(String(value.action))
      )
        throw new AssistantError("invalid");
      scope = value.scope;
      operation = value.operationId;
      action =
        value.action === "apply" ? "execute" : (value.action as typeof action);
    }
    if (!/^[a-f0-9]{64}$/.test(scope)) throw new AssistantError("invalid");
    const principal: AssistantPrincipal = await assistantUntil(
      signal,
      authorize(scope),
    );
    if (principal.scope !== scope || principal.workspace === "athlete")
      throw new AssistantError("denied");
    const result = await assistantUntil(
      signal,
      command(principal, action, operation ?? null),
    );
    if (action === "pending")
      return assistantResponse({ state: "ready", scope, pending: result });
    let refreshFailed = false;
    if (action === "execute" && result?.state === "committed") {
      try {
        await assistantUntil(signal, committed(principal, result));
      } catch {
        refreshFailed = true;
      }
    }
    const response = assistantResponse(
      result ?? { state: "unknown", operationId: operation },
    );
    if (refreshFailed)
      response.headers.set("x-movx-assistant-refresh", "unavailable");
    return response;
  } catch (error) {
    const state = error instanceof AssistantError ? error.code : "unavailable";
    return assistantResponse(
      { state },
      state === "denied" ? 403 : state === "invalid" ? 400 : 503,
    );
  }
}

// Unlike mutation handling, this read's port combines current authorization
// and recovery in the same transaction. Failed/expired reads are never empty.
export async function assistantPendingHttp(
  request: Request,
  read: (
    scope: string,
  ) => Promise<{ scope: string; pending: AssistantToolResult | null }>,
  timeout = 30000,
) {
  try {
    if (request.method !== "GET")
      return assistantResponse({ state: "invalid" }, 405);
    const url = new URL(request.url),
      scope = url.searchParams.get("scope") ?? "";
    if (
      !/^[a-f0-9]{64}$/.test(scope) ||
      url.searchParams.getAll("scope").length !== 1 ||
      [...url.searchParams.keys()].some((key) => key !== "scope")
    )
      throw new AssistantError("invalid");
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(timeout),
    ]);
    const result = await assistantUntil(signal, read(scope));
    if (result.scope !== scope) throw new AssistantError("denied");
    if (
      result.pending !== null &&
      (!assistantRecord(result.pending) ||
        !assistantUuid(result.pending.operationId))
    )
      throw new AssistantError("unknown");
    return assistantResponse({ state: "ready", ...result });
  } catch (error) {
    const state = error instanceof AssistantError ? error.code : "unavailable";
    return assistantResponse(
      { state },
      state === "invalid" ? 400 : state === "denied" ? 403 : 503,
    );
  }
}
