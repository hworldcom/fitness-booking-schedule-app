import "server-only";
import { assistantUuid } from "@/domain/assistant";
import { parseDatabaseUrl } from "@/server/db/config";
import environments from "../../../config/supabase-environments.json";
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
  sharedBudget?: true;
}>;
export function assistantConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  purpose:
    | "assistant"
    | "booking-description"
    | "gym-description"
    | "session-description" = "assistant",
): AssistantConfig | null {
  if (env.MOVX_ASSISTANT_ENABLED !== "true") return null;
  if (
    purpose === "session-description" &&
    env.MOVX_SESSION_DESCRIPTION_AI_ENABLED !== "true"
  )
    return null;
  try {
    const provider = env.MOVX_ASSISTANT_PROVIDER ?? "openai",
      model = env.MOVX_ASSISTANT_MODEL ?? "gpt-6-luna";
    const profiles = env.MOVX_ASSISTANT_PROFILES
      ? env.MOVX_ASSISTANT_PROFILES.split(",")
      : [];
    const key = env.OPENAI_API_KEY ?? "",
      scopeKey = env.MOVX_ASSISTANT_SCOPE_KEY ?? "",
      environment = env.MOVX_ASSISTANT_ENVIRONMENT ?? "";
    const authority = env.MOVX_ASSISTANT_AUTHORITY_ID,
      policy = env.MOVX_ASSISTANT_POLICY_ID;
    if (
      provider !== "openai" ||
      model !== "gpt-6-luna" ||
      profiles.length > 25 ||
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
    const topology = env.MOVX_ASSISTANT_BUDGET_TOPOLOGY ?? "same-dataset";
    if (
      !["same-dataset", "shared-dev", "local-description-shared-dev"].includes(
        topology,
      )
    )
      return null;
    const localDescription = topology === "local-description-shared-dev";
    const sharedBudget = topology === "shared-dev" || localDescription;
    if (localDescription) {
      if (
        (purpose !== "booking-description" &&
          purpose !== "session-description") ||
        env.NODE_ENV !== "development" ||
        env.MOVX_HOSTED_ENVIRONMENT ||
        env.NEXT_PUBLIC_SITE_URL !== "http://localhost:3100" ||
        new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? "").href !==
          "http://127.0.0.1:55321/" ||
        profiles.length !== 1 ||
        environment !== "uat-shared" ||
        a.hostname !== "127.0.0.1" ||
        a.port !== "55322" ||
        a.pathname !== "/postgres" ||
        a.username !== "repx_runtime_login" ||
        a.search ||
        a.hash ||
        b.username !==
          "movx_local_description_ai_login." + environments.dev.projectRef ||
        b.port !== "6543" ||
        !b.password ||
        b.pathname !== "/postgres" ||
        !b.hostname.endsWith(".pooler.supabase.com") ||
        b.search ||
        b.hash
      )
        return null;
    } else if (sharedBudget) {
      // Only the explicitly selected prod -> central-dev financial topology.
      // The ordinary actor/domain connection remains production-only.
      if (
        env.MOVX_HOSTED_ENVIRONMENT !== "prod" ||
        env.NEXT_PUBLIC_SITE_URL !== "https://movx.club" ||
        new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname !==
          environments.prod.projectRef + ".supabase.co" ||
        a.username !==
          environments.prod.runtimeUser + "." + environments.prod.projectRef ||
        b.username !==
          "movx_prod_shared_ai_login." + environments.dev.projectRef ||
        ![a, b].every(
          (url) =>
            url.port === "6543" &&
            !!url.password &&
            url.pathname === "/postgres" &&
            url.hostname.endsWith(".pooler.supabase.com") &&
            !url.search &&
            !url.hash,
        )
      )
        return null;
    }
    if (
      (!sharedBudget &&
        (a.hostname !== b.hostname ||
          a.port !== b.port ||
          a.pathname !== b.pathname)) ||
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
      ...(sharedBudget ? { sharedBudget: true as const } : {}),
    };
  } catch {
    return null;
  }
}
