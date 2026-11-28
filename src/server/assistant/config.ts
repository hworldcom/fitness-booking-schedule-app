import "server-only";
import { assistantUuid } from "@/domain/assistant";
import { parseDatabaseUrl } from "@/server/db/config";
export type AssistantConfig = Readonly<{
  provider: "openai";
  model: "gpt-6-luna";
  key: string;
  scopeKey: string;
  profiles: readonly string[];
  environment: string;
  authority: string;
  policy: string;
  workerUrl: string;
}>;
export function assistantConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): AssistantConfig | null {
  if (env.MOVX_ASSISTANT_ENABLED !== "true") return null;
  try {
    const provider = env.MOVX_ASSISTANT_PROVIDER ?? "openai",
      model = env.MOVX_ASSISTANT_MODEL ?? "gpt-6-luna";
    const profiles = (env.MOVX_ASSISTANT_PROFILES ?? "").split(",");
    const key = env.OPENAI_API_KEY ?? "",
      scopeKey = env.MOVX_ASSISTANT_SCOPE_KEY ?? "",
      environment = env.MOVX_ASSISTANT_ENVIRONMENT ?? "";
    const authority = env.MOVX_ASSISTANT_AUTHORITY_ID,
      policy = env.MOVX_ASSISTANT_POLICY_ID;
    if (
      provider !== "openai" ||
      model !== "gpt-6-luna" ||
      profiles.length > 25 ||
      !profiles.length ||
      !profiles.every(assistantUuid) ||
      key.length < 16 ||
      key.length > 256 ||
      /[\r\n]/.test(key) ||
      !/^[A-Za-z0-9+/]{43}=$/.test(scopeKey) ||
      Buffer.from(scopeKey, "base64").length !== 32 ||
      !assistantUuid(authority) ||
      !assistantUuid(policy) ||
      !/[a-z]/.test(environment) ||
      !/^[a-z][a-z0-9-]{1,39}$/.test(environment) ||
      ![
        env.MOVX_ASSISTANT_ACTIVATION_REVIEW,
        env.MOVX_ASSISTANT_DATA_REVIEW,
      ].every((v) => v && /^[A-Za-z0-9:_./-]{3,160}$/.test(v))
    )
      return null;
    const ordinary = parseDatabaseUrl(env.DATABASE_URL),
      worker = parseDatabaseUrl(env.AI_BUDGET_WORKER_DATABASE_URL);
    const a = new URL(ordinary.connectionString),
      b = new URL(worker.connectionString);
    if (
      a.hostname !== b.hostname ||
      a.port !== b.port ||
      a.pathname !== b.pathname ||
      a.username === b.username
    )
      return null;
    return {
      provider,
      model,
      key,
      scopeKey,
      profiles,
      environment,
      authority,
      policy,
      workerUrl: worker.connectionString,
    };
  } catch {
    return null;
  }
}
