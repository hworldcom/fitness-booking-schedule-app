import "server-only";
import { assistantRecord } from "@/domain/assistant";
import {
  AssistantError,
  type AssistantPrincipal,
} from "@/server/assistant/contracts";
import type { SpeechConfig } from "@/server/assistant/speech-config";
import type { SpeechResult } from "@/server/assistant/speech-contracts";
import { withAssistantBudget } from "./repository";
import type postgres from "postgres";

export function supportedSpeechTerms(value: unknown) {
  return (
    assistantRecord(value) &&
    value.provider === "openai" &&
    value.model === "gpt-realtime-2.1-mini" &&
    value.tier === "standard" &&
    value.currency === "USD" &&
    value.features === "speech-tokens" &&
    [
      ["inputPerMillion", 0.6],
      ["textOutputPerMillion", 2.4],
      ["audioOutputPerMillion", 20],
    ].every(
      ([key, minimum]) =>
        typeof value[String(key)] === "string" &&
        Number.isFinite(Number(value[String(key)])) &&
        Number(value[String(key)]) >= Number(minimum),
    )
  );
}
export async function speechTerms(
  config: SpeechConfig,
  connection?: postgres.Sql,
) {
  return withAssistantBudget(
    config.assistant,
    async (db) => {
      const [row] =
        await db`select app.ai_speech_policy_terms(${config.assistant.authority}::uuid,${config.policy}::uuid,${config.assistant.environment}) value`;
      return supportedSpeechTerms(row?.value);
    },
    connection,
  );
}
export async function reserveSpeechBudget(
  config: SpeechConfig,
  principal: AssistantPrincipal,
  operation: string,
  digest: string,
  connection?: postgres.Sql,
): Promise<"admitted" | "recovered" | "limit" | "unavailable"> {
  return withAssistantBudget(
    config.assistant,
    async (db) => {
      const [terms] =
        await db`select app.ai_speech_policy_terms(${config.assistant.authority}::uuid,${config.policy}::uuid,${config.assistant.environment}) value`;
      if (!supportedSpeechTerms(terms?.value)) return "unavailable";
      const value = await db.begin(async (tx) => {
        const actor = principal.actor;
        await tx`select set_config('app.current_auth_user_id',${actor.authUserId},true),set_config('app.current_profile_id',${actor.profileId},true),set_config('app.current_run_id',${actor.runId},true),set_config('app.current_run_role',${actor.runRole},true)`;
        const [row] =
          await tx`select app.reserve_ai_speech_budget(${operation}::uuid,${config.assistant.authority}::uuid,${config.policy}::uuid,${config.assistant.environment},${digest}) value`;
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
export async function settleSpeechBudget(
  config: SpeechConfig,
  operation: string,
  usage: SpeechResult["usage"],
  connection?: postgres.Sql,
): Promise<"settled" | "unknown"> {
  return withAssistantBudget(
    config.assistant,
    async (db) => {
      const value = usage
        ? {
            final: true,
            provider: "openai",
            model: "gpt-realtime-2.1-mini",
            tier: "standard",
            currency: "USD",
            features: "speech-tokens",
            requestId: usage.reference,
            inputTokens: usage.inputTokens,
            textTokens: usage.textTokens,
            audioTokens: usage.audioTokens,
          }
        : null;
      const [row] =
        await db`select app.settle_ai_speech_budget(${operation}::uuid,${config.assistant.authority}::uuid,${db.json(value)}::jsonb) value`;
      return assistantRecord(row?.value) && row.value.state === "settled"
        ? "settled"
        : "unknown";
    },
    connection,
  );
}
