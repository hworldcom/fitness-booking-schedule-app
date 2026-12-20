import "server-only";
import type { AssistantEvent, AssistantRequest } from "@/domain/assistant";
import type { MessageTiming } from "./message-timing";
import {
  assistantJson,
  assistantRecord,
  assistantUuid,
  parseAssistantToolResult,
} from "@/domain/assistant";
import {
  AssistantError,
  assistantUntil,
  type AssistantConversation,
  type AssistantDependencies,
  type AssistantProviderEvent,
  type AssistantPrincipal,
} from "./contracts";

// Verification never reserves inference or executes a mutation. Domain adapters
// must still prove exact actor/payload ownership; references are not credentials.
export async function verifyAssistantTool(
  input: { scope: string; tool: string; operationId: string; args: unknown },
  deps: AssistantDependencies,
  signal: AbortSignal,
) {
  if (
    !assistantUuid(input.operationId) ||
    !assistantRecord(input.args) ||
    !assistantJson(input.args) ||
    Buffer.byteLength(JSON.stringify(input.args)) > 4096
  )
    throw new AssistantError("invalid");
  const principal = await assistantUntil(signal, deps.authorize(input.scope));
  if (principal.scope !== input.scope || principal.workspace === "athlete")
    throw new AssistantError("denied");
  const tool = deps.tools.find((t) => t.definition.name === input.tool);
  if (!tool?.mutation || !tool.recover || !tool.bind)
    throw new AssistantError("denied");
  const args = tool.parse(input.args);
  if (!args || !assistantRecord(args) || !assistantJson(args))
    throw new AssistantError("invalid");
  const value = await assistantUntil(
    signal,
    tool.recover(principal, args, input.operationId),
  );
  return (
    parseAssistantToolResult(value, input.operationId) ?? {
      state: "unknown" as const,
      operationId: input.operationId,
    }
  );
}

export async function runAssistant(
  request: AssistantRequest,
  dependencies: AssistantDependencies,
  emit: (event: AssistantEvent) => void,
  signal: AbortSignal,
  timing?: MessageTiming,
) {
  timing?.mark("runtime-authorize");
  try {
    const prepared = await prepareAssistantRun(request, dependencies, signal);
    await prepared.run(emit, timing);
  } catch (error) {
    if (!signal.aborted)
      emit({
        scope: request.scope,
        turnId: request.turnId,
        type: "error",
        code: error instanceof AssistantError ? error.code : "unavailable",
      });
  }
}

// Only server authorization can mint this single-use closure. HTTP obtains it
// before returning headers; direct runtime callers use the same authorization.
export async function prepareAssistantRun(
  request: AssistantRequest,
  dependencies: AssistantDependencies,
  signal: AbortSignal,
) {
  const principal = await assistantUntil(
    signal,
    dependencies.authorize(request.scope),
  );
  if (
    principal.scope !== request.scope ||
    (principal.workspace ?? "coach") !== request.view
  )
    throw new AssistantError("denied");
  let consumed = false;
  return {
    principal,
    async run(emit: (event: AssistantEvent) => void, timing?: MessageTiming) {
      if (consumed) throw new AssistantError("invalid");
      consumed = true;
      return runAuthorizedAssistant(
        request,
        dependencies,
        principal,
        emit,
        signal,
        timing,
      );
    },
  };
}

async function runAuthorizedAssistant(
  request: AssistantRequest,
  dependencies: AssistantDependencies,
  principal: AssistantPrincipal,
  emit: (event: AssistantEvent) => void,
  signal: AbortSignal,
  timing?: MessageTiming,
) {
  const send = (value: Omit<AssistantEvent, "scope" | "turnId">) => {
    if (!signal.aborted)
      emit({ ...value, scope: request.scope, turnId: request.turnId });
  };
  let mutation: string | undefined;
  try {
    if (signal.aborted) throw new AssistantError("cancelled");
    timing?.mark("prepare");
    const availableTools =
      principal.workspace === "athlete" ? [] : dependencies.tools;
    const provider = dependencies.provider(),
      tools = new Map(
        availableTools.map((tool) => [tool.definition.name, tool]),
      );
    if (
      tools.size !== availableTools.length ||
      tools.size > 13 ||
      availableTools.some((t) => t.mutation && (!t.bind || !t.recover))
    )
      throw new AssistantError("unavailable");
    const continuations = [...tools.values()].flatMap((tool) => {
      const args = tool.continuation?.(request, principal);
      return args === null || args === undefined
        ? []
        : [{ id: "selected-choice", name: tool.definition.name, args }];
    });
    if (continuations.length > 1) throw new AssistantError("invalid");
    const conversation: AssistantConversation[] = [...request.messages];
    let textBytes = 0,
      mutations = 0;
    send({ type: "start" });
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) timing?.mark("provider-authorize");
      const current =
        attempt === 0
          ? principal
          : await assistantUntil(signal, dependencies.authorize(request.scope));
      if (current.scope !== principal.scope) throw new AssistantError("denied");
      let call:
        | Extract<AssistantProviderEvent, { type: "complete" }>["calls"][number]
        | undefined = attempt === 0 ? continuations[0] : undefined;
      if (!call) {
        timing?.mark("prepare");
        let prepared = provider.prepare(
          conversation,
          [...tools.values()].map((t) => t.definition),
          principal.workspace === "athlete" ? "athlete" : request.context,
        );
        if (prepared.countInput) {
          timing?.mark("input-count");
          const inputLimit = await assistantUntil(
            signal,
            prepared.countInput(signal),
          );
          if (
            !Number.isSafeInteger(inputLimit) ||
            inputLimit < 1 ||
            inputLimit > prepared.inputLimit
          )
            throw new AssistantError("unavailable");
          prepared = { ...prepared, inputLimit };
          // The free network preflight is not an authorization grant. Recheck
          // current eligibility/scope before committing any paid reservation.
          timing?.mark("provider-authorize");
          const authorized = await assistantUntil(
            signal,
            dependencies.authorize(request.scope),
          );
          if (authorized.scope !== principal.scope)
            throw new AssistantError("denied");
        }
        const operation = dependencies.command(
          principal,
          request.turnId,
          `provider:${attempt}`,
        );
        timing?.mark("admission");
        const admitted = await assistantUntil(
          signal,
          dependencies.reserve(principal, operation, prepared, provider),
        );
        if (admitted !== "admitted")
          throw new AssistantError(
            admitted === "limit"
              ? "budget"
              : admitted === "recovered"
                ? "conflict"
                : "unavailable",
          );
        let terminal:
          Extract<AssistantProviderEvent, { type: "complete" }> | undefined;
        try {
          timing?.mark("provider");
          const iterator = prepared.stream(signal)[Symbol.asyncIterator]();
          try {
            for (;;) {
              const next = await assistantUntil(signal, iterator.next());
              if (next.done) break;
              if (next.value.type === "text") {
                textBytes += Buffer.byteLength(next.value.text);
                if (textBytes > 8192) throw new AssistantError("limit");
                send({ type: "text", text: next.value.text });
              } else {
                if (terminal) throw new AssistantError("invalid");
                terminal = next.value;
              }
            }
          } finally {
            void iterator.return?.().catch(() => {});
          }
        } catch (error) {
          timing?.mark("settlement");
          await dependencies
            .settle(operation, null, provider)
            .catch(() => false);
          throw error;
        }
        if (!terminal) {
          timing?.mark("settlement");
          await dependencies
            .settle(operation, null, provider)
            .catch(() => false);
          throw new AssistantError("unknown");
        }
        // Charge evidence survives cancellation/revocation; it is not an actor read.
        timing?.mark("settlement");
        if (!(await dependencies.settle(operation, terminal.usage, provider)))
          throw new AssistantError("unknown");
        if (signal.aborted) throw new AssistantError("cancelled");
        if (!terminal.calls.length) {
          send({ type: "done" });
          return;
        }
        if (terminal.calls.length !== 1) throw new AssistantError("limit");
        call = terminal.calls[0];
      }
      timing?.mark("tool-validation");
      const tool = tools.get(call.name);
      if (
        !tool ||
        !/^[a-z][a-z0-9_]{1,47}$/.test(call.name) ||
        !/^[A-Za-z0-9_-]{1,120}$/.test(call.id) ||
        !assistantRecord(call.args) ||
        !assistantJson(call.args) ||
        Object.keys(call.args).some((key) =>
          [
            "authUserId",
            "profileId",
            "runId",
            "runRole",
            "operationId",
            "commandId",
          ].includes(key),
        ) ||
        Buffer.byteLength(JSON.stringify(call.args)) > 4096
      )
        throw new AssistantError("invalid");
      const parsed = tool.parse(call.args);
      if (
        !parsed ||
        !assistantRecord(parsed) ||
        !assistantJson(parsed) ||
        Buffer.byteLength(JSON.stringify(parsed)) > 4096
      )
        throw new AssistantError("invalid");
      const args = JSON.parse(JSON.stringify(parsed)) as typeof parsed;
      const freeze = (value: unknown): void => {
        if (value && typeof value === "object") {
          Object.values(value).forEach(freeze);
          Object.freeze(value);
        }
      };
      freeze(args);
      if (!tool.allowed(request, args)) throw new AssistantError("denied");
      timing?.mark("tool-authorize");
      const actor = await assistantUntil(
        signal,
        dependencies.authorize(request.scope),
      );
      if (actor.scope !== principal.scope) throw new AssistantError("denied");
      if (tool.mutation && ++mutations > 1) throw new AssistantError("limit");
      const command = dependencies.command(
        principal,
        request.turnId,
        `tool:${call.name}`,
      );
      if (tool.mutation) mutation = command;
      if (signal.aborted) throw new AssistantError("cancelled");
      if (tool.mutation) {
        let bound;
        try {
          timing?.mark("tool-bind");
          bound = await assistantUntil(
            signal,
            tool.bind!(actor, args, command, signal),
          );
        } catch {
          send({
            type: "tool",
            result: { state: "unknown", operationId: command },
          });
          throw new AssistantError("unknown");
        }
        if (bound !== null) {
          const recovered = parseAssistantToolResult(bound, command);
          send({
            type: "tool",
            result: recovered ?? { state: "unknown", operationId: command },
          });
          send({ type: "done" });
          return;
        }
      }
      if (signal.aborted) throw new AssistantError("cancelled");
      let result;
      try {
        timing?.mark("tool-execute");
        result = parseAssistantToolResult(
          await assistantUntil(
            signal,
            tool.execute(actor, args, command, signal),
          ),
          tool.mutation ? command : undefined,
        );
      } catch (error) {
        if (tool.mutation) {
          send({
            type: "tool",
            result: { state: "unknown", operationId: command },
          });
          throw new AssistantError("unknown");
        }
        throw error;
      }
      if (!result || (!tool.mutation && result.state === "committed")) {
        if (tool.mutation)
          send({
            type: "tool",
            result: { state: "unknown", operationId: command },
          });
        throw new AssistantError(tool.mutation ? "unknown" : "invalid");
      }
      // Once verified, a commit never becomes a rejected save because refresh failed.
      send({ type: "tool", result });
      timing?.mark("orchestration");
      mutation = undefined;
      if (
        [
          "unknown",
          "conflict",
          "unavailable",
          "denied",
          "needs-input",
          "rejected",
        ].includes(result.state)
      ) {
        send({ type: "done" });
        return;
      }
      conversation.push(
        { kind: "call", id: call.id, name: call.name, args },
        { kind: "result", id: call.id, result },
      );
    }
    throw new AssistantError("limit");
  } catch (error) {
    send({
      type: "error",
      code: mutation
        ? "unknown"
        : error instanceof AssistantError
          ? error.code
          : "unavailable",
    });
  }
}
