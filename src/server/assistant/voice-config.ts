import "server-only";
import { assistantUuid } from "@/domain/assistant";
import { assistantConfig, type AssistantConfig } from "./config";
export type VoiceConfig = Readonly<{
  assistant: AssistantConfig;
  policy: string;
}>;
export function assistantVoiceConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): VoiceConfig | null {
  const assistant = assistantConfig(env),
    policy = env.MOVX_ASSISTANT_AUDIO_POLICY_ID;
  return assistant &&
    env.MOVX_ASSISTANT_VOICE_ENABLED === "true" &&
    assistantUuid(policy)
    ? { assistant, policy }
    : null;
}
