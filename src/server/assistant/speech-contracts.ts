import "server-only";
import type { AssistantPrincipal } from "./contracts";
export type SpeechUsage = Readonly<{
  reference: string;
  inputTokens: number;
  textTokens: number;
  audioTokens: number;
}>;
export type SpeechResult = Readonly<{
  audio: Uint8Array | null;
  usage: SpeechUsage | null;
}>;
export type SpeechDependencies = Readonly<{
  authorize(scope?: string): Promise<AssistantPrincipal>;
  ready(
    principal: AssistantPrincipal,
  ): Promise<"ready" | "unavailable" | "exhausted">;
  operation(principal: AssistantPrincipal, requestId: string): string;
  reserve(
    principal: AssistantPrincipal,
    operation: string,
    digest: string,
  ): Promise<"admitted" | "recovered" | "limit" | "unavailable">;
  settle(
    operation: string,
    usage: SpeechUsage | null,
  ): Promise<"settled" | "unknown">;
  synthesize(text: string, signal: AbortSignal): Promise<SpeechResult>;
}>;
