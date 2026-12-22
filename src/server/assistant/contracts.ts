import "server-only";
import type {
  AssistantFailure,
  AssistantJson,
  AssistantMessage,
  AssistantRequest,
  AssistantToolResult,
} from "@/domain/assistant";
import type { AuthorizedActor } from "@/server/authorization/contracts";
export class AssistantError extends Error {
  constructor(readonly code: AssistantFailure) {
    super(code);
    this.name = "AssistantError";
  }
}
export type AssistantConversation =
  | AssistantMessage
  | Readonly<{
      kind: "call";
      id: string;
      name: string;
      args: Record<string, AssistantJson>;
    }>
  | Readonly<{ kind: "result"; id: string; result: AssistantToolResult }>;
export type AssistantDefinition = Readonly<{
  name: string;
  description: string;
  parameters: Record<string, AssistantJson>;
}>;
export type AssistantUsage = Readonly<{
  reference: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
}>;
export type AssistantProviderEvent =
  | Readonly<{ type: "text"; text: string }>
  | Readonly<{
      type: "complete";
      calls: readonly {
        id: string;
        name: string;
        args: Record<string, AssistantJson>;
      }[];
      usage: AssistantUsage;
    }>;
export type AssistantPrepared = Readonly<{
  inputLimit: number;
  outputLimit: number;
  // Optional free preflight of this immutable complete input. Paid transport
  // still requires fresh authorization and atomic budget admission afterwards.
  countInput?(signal: AbortSignal): Promise<number>;
  stream(signal: AbortSignal): AsyncIterable<AssistantProviderEvent>;
}>;
export type AssistantProvider = Readonly<{
  id: string;
  model: string;
  billing: Readonly<{ tier: string; currency: string; features: string }>;
  acceptsCostBasis(terms: Readonly<Record<string, unknown>>): boolean;
  prepare(
    conversation: readonly AssistantConversation[],
    tools: readonly AssistantDefinition[],
    context: string,
  ): AssistantPrepared;
}>;
export type AssistantPrincipal = Readonly<{
  actor: AuthorizedActor;
  scope: string;
  workspace?: "athlete";
}>;
export type AssistantTool = Readonly<{
  definition: AssistantDefinition;
  mutation: boolean;
  parse(value: unknown): Record<string, AssistantJson> | null;
  // Explicit application selections can resume without model interpretation.
  // This supplies arguments only; all ordinary command authority still applies.
  continuation?(
    request: AssistantRequest,
    principal: AssistantPrincipal,
  ): Record<string, AssistantJson> | null;
  // Stage adapters validate explicit intent, owned targets and current revisions.
  allowed(
    request: AssistantRequest,
    args: Record<string, AssistantJson>,
  ): boolean;
  // Mutations must atomically bind/recover this command via durable domain authority.
  execute(
    principal: AssistantPrincipal,
    args: Record<string, AssistantJson>,
    operationId: string,
    signal: AbortSignal,
  ): Promise<unknown>;
  // Atomically bind exact actor/target/payload; null admits, a result recovers/blocks.
  // This boundary must also fence conflicting unresolved mutations across turns/tabs.
  bind?(
    principal: AssistantPrincipal,
    args: Record<string, AssistantJson>,
    operationId: string,
    signal?: AbortSignal,
  ): Promise<unknown | null>;
  recover?(
    principal: AssistantPrincipal,
    args: Record<string, AssistantJson>,
    operationId: string,
  ): Promise<unknown>;
}>;
export type AssistantDependencies = Readonly<{
  authorize(scope?: string): Promise<AssistantPrincipal>;
  reserve(
    principal: AssistantPrincipal,
    operationId: string,
    prepared: AssistantPrepared,
    provider: AssistantProvider,
  ): Promise<"admitted" | "recovered" | "limit" | "unavailable">;
  settle(
    operationId: string,
    usage: AssistantUsage | null,
    provider: AssistantProvider,
  ): Promise<boolean>;
  provider(): AssistantProvider;
  command(principal: AssistantPrincipal, turnId: string, step: string): string;
  tools: readonly AssistantTool[];
}>;
export async function assistantUntil<T>(
  signal: AbortSignal,
  work: Promise<T>,
): Promise<T> {
  if (signal.aborted) {
    // Work may already have rejected while the caller evaluated its arguments.
    // Observe it even when cancellation wins before Promise.race is attached.
    void work.catch(() => {});
    throw new AssistantError("cancelled");
  }
  let cancel: () => void = () => {};
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        cancel = () => reject(new AssistantError("cancelled"));
        signal.addEventListener("abort", cancel, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
