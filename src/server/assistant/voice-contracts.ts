import "server-only";
import type { AssistantPrincipal } from "./contracts";
export type Transcription = Readonly<{
  text: string;
  usage: { reference: string; seconds: number } | null;
}>;
export type VoiceDependencies = Readonly<{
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
    durationMillis: number,
  ): Promise<"admitted" | "recovered" | "limit" | "unavailable">;
  settle(
    operation: string,
    usage: Transcription["usage"],
  ): Promise<"settled" | "unknown">;
  transcribe(audio: Uint8Array, signal: AbortSignal): Promise<Transcription>;
}>;
