import "server-only";
import type { AssistantPrincipal } from "./contracts";
import { AssistantError } from "./contracts";
const providerFailures = [
  "connection",
  "protocol",
  "provider-timeout",
  "cancelled",
  "provider",
  "audio-limit",
  "rate_limit_exceeded",
  "insufficient_quota",
  "model_not_found",
  "permission_denied",
  "invalid_request_error",
  "invalid_value",
  "unsupported_parameter",
  "server_error",
] as const;
export type SpeechProviderFailure = (typeof providerFailures)[number];
export class SpeechSynthesisError extends AssistantError {
  readonly reason: SpeechProviderFailure;
  constructor(reason: SpeechProviderFailure, cancelled = false) {
    super(cancelled ? "cancelled" : "unavailable");
    this.reason = providerFailures.includes(reason) ? reason : "provider";
  }
}
export function speechProviderFailure(code: unknown): SpeechProviderFailure {
  return providerFailures.find((value) => value === code) ?? "provider";
}
export type SpeechUsage = Readonly<{
  reference: string;
  inputTokens: number;
  textTokens: number;
  audioTokens: number;
}>;
export type SpeechResult = Readonly<{
  audio: Uint8Array | null;
  usage: SpeechUsage | null;
  rejection?: "incomplete" | "usage" | "audio" | "transcript";
}>;
export type SpeechProviderMilestone =
  | "connect-start"
  | "socket-open"
  | "session-ready"
  | "first-audio"
  | "response-done";
export type SpeechDependencies = Readonly<{
  authorize(scope?: string): Promise<AssistantPrincipal>;
  revalidate(principal: AssistantPrincipal): Promise<AssistantPrincipal>;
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
