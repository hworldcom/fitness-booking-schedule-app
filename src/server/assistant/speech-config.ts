import "server-only";
import { assistantUuid } from "@/domain/assistant";
import { assistantConfig, type AssistantConfig } from "./config";
export type SpeechConfig = Readonly<{
  assistant: AssistantConfig;
  policy: string;
}>;
export function assistantSpeechConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): SpeechConfig | null {
  const assistant = assistantConfig(env),
    policy = env.MOVX_ASSISTANT_SPEECH_POLICY_ID;
  return assistant &&
    env.MOVX_ASSISTANT_SPEECH_ENABLED === "true" &&
    assistantUuid(policy)
    ? { assistant, policy }
    : null;
}
