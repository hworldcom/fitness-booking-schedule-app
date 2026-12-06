import "server-only";
import { AssistantError } from "./contracts";
import {
  assistantCommand,
  assistantDependencies,
  assistantStatus,
} from "./service";
import type { SpeechConfig } from "./speech-config";
import type { SpeechDependencies } from "./speech-contracts";
import {
  speechTerms,
  reserveSpeechBudget,
  settleSpeechBudget,
} from "@/server/db/assistant/speech-repository";
import { openAISpeech } from "./providers/openai-speech";

export function speechDependencies(config: SpeechConfig): SpeechDependencies {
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
      return (await speechTerms(config)) ? "ready" : "unavailable";
    },
    operation: (principal, requestId) =>
      assistantCommand(
        config.assistant,
        principal.scope,
        requestId,
        "speech:synthesize",
      ),
    reserve: (principal, operation, digest) =>
      reserveSpeechBudget(config, principal, operation, digest),
    settle: (operation, usage) => settleSpeechBudget(config, operation, usage),
    synthesize: openAISpeech(config.assistant.key),
  };
}
