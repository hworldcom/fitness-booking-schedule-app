import "server-only";
import { AssistantError } from "./contracts";
import {
  assistantCommand,
  assistantDependencies,
  assistantStatus,
} from "./service";
import type { VoiceConfig } from "./voice-config";
import type { VoiceDependencies } from "./voice-contracts";
import {
  audioTerms,
  reserveAudioBudget,
  settleAudioBudget,
} from "@/server/db/assistant/audio-repository";
import { openAITranscription } from "./providers/openai-transcription";

export function voiceDependencies(config: VoiceConfig): VoiceDependencies {
  const base = assistantDependencies(config.assistant);
  return {
    authorize: base.authorize,
    ready: async (principal) => {
      const status = await assistantStatus();
      if (
        !("scope" in status) ||
        !status.scope ||
        status.scope !== principal.scope
      )
        throw new AssistantError("denied");
      if (status.state !== "ready")
        return status.state === "exhausted" ? "exhausted" : "unavailable";
      return (await audioTerms(config)) ? "ready" : "unavailable";
    },
    operation: (principal, requestId) =>
      assistantCommand(
        config.assistant,
        principal.scope,
        requestId,
        "voice:transcribe",
      ),
    reserve: (principal, operation, digest, duration) =>
      reserveAudioBudget(config, principal, operation, digest, duration),
    settle: (operation, usage) => settleAudioBudget(config, operation, usage),
    transcribe: openAITranscription(config.assistant.key),
  };
}
