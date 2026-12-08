import "server-only";
import { assistantRecord } from "@/domain/assistant";
import {
  AssistantError,
  type AssistantPrincipal,
} from "@/server/assistant/contracts";
import type { VoiceConfig } from "@/server/assistant/voice-config";
import type { Transcription } from "@/server/assistant/voice-contracts";
import { withAssistantBudget } from "./repository";
import type postgres from "postgres";

export function supportedAudioTerms(value: unknown) {
  return (
    assistantRecord(value) &&
    value.provider === "openai" &&
    value.model === "gpt-transcribe" &&
    value.tier === "standard" &&
    value.currency === "USD" &&
    value.features === "transcription-duration" &&
    typeof value.pricePerMinute === "string" &&
    Number.isFinite(Number(value.pricePerMinute)) &&
    Number(value.pricePerMinute) >= 0.0045
  );
}
export async function audioTerms(
  config: VoiceConfig,
  connection?: postgres.Sql,
) {
  return withAssistantBudget(
    config.assistant,
    async (db) => {
      const [row] =
        await db`select app.ai_audio_policy_terms(${config.assistant.authority}::uuid,${config.policy}::uuid,${config.assistant.environment}) value`;
      return supportedAudioTerms(row?.value);
    },
    connection,
  );
}
export async function reserveAudioBudget(
  config: VoiceConfig,
  principal: AssistantPrincipal,
  operation: string,
  digest: string,
  duration: number,
  connection?: postgres.Sql,
): Promise<"admitted" | "recovered" | "limit" | "unavailable"> {
  return withAssistantBudget(
    config.assistant,
    async (db) => {
      const [terms] =
        await db`select app.ai_audio_policy_terms(${config.assistant.authority}::uuid,${config.policy}::uuid,${config.assistant.environment}) value`;
      if (!supportedAudioTerms(terms?.value)) return "unavailable";
      const value = await db.begin(async (tx) => {
        const actor = principal.actor;
        await tx`select set_config('app.current_auth_user_id',${actor.authUserId},true),set_config('app.current_profile_id',${actor.profileId},true),set_config('app.current_run_id',${actor.runId},true),set_config('app.current_run_role',${actor.runRole},true)`;
        const [row] =
          await tx`select app.reserve_ai_audio_budget(${operation}::uuid,${config.assistant.authority}::uuid,${config.policy}::uuid,${config.assistant.environment},${digest},${duration}) value`;
        return row?.value;
      });
      if (!assistantRecord(value) || value.operationId !== operation)
        throw new AssistantError("unknown");
      if (value.sendAllowed === true && value.state === "reserved")
        return "admitted";
      if (value.sendAllowed !== false) throw new AssistantError("unknown");
      return value.state === "exhausted"
        ? "limit"
        : value.reservedNanoeur !== undefined
          ? "recovered"
          : "unavailable";
    },
    connection,
  );
}
export async function settleAudioBudget(
  config: VoiceConfig,
  operation: string,
  usage: Transcription["usage"],
  connection?: postgres.Sql,
): Promise<"settled" | "unknown"> {
  return withAssistantBudget(
    config.assistant,
    async (db) => {
      const value = usage
        ? {
            final: true,
            provider: "openai",
            model: "gpt-transcribe",
            tier: "standard",
            currency: "USD",
            features: "transcription-duration",
            requestId: usage.reference,
            seconds: Math.ceil(usage.seconds * 1000) / 1000,
          }
        : null;
      const [row] =
        await db`select app.settle_ai_audio_budget(${operation}::uuid,${config.assistant.authority}::uuid,${db.json(value)}::jsonb) value`;
      return assistantRecord(row?.value) && row.value.state === "settled"
        ? "settled"
        : "unknown";
    },
    connection,
  );
}
