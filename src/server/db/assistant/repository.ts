import "server-only";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { parseDatabaseUrl } from "../config";
import type { ActorDatabaseTransaction } from "../authorization/repository";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import type { AssistantConfig } from "@/server/assistant/config";
import {
  AssistantError,
  type AssistantPrepared,
  type AssistantProvider,
  type AssistantUsage,
} from "@/server/assistant/contracts";
import { assistantRecord } from "@/domain/assistant";

const cacheMetadataSupport = new WeakMap<postgres.Sql, boolean>();

export async function assistantPremium(tx: ActorDatabaseTransaction) {
  const rows = await tx.execute<{ value: unknown }>(
    sql`select app.current_premium_ai_access() value`,
  );
  if (rows.length !== 1) throw new AssistantError("unavailable");
  return assistantPremiumValue(rows[0]?.value);
}
export function assistantPremiumValue(value: unknown) {
  if (!assistantRecord(value) || typeof value.premium !== "boolean")
    throw new AssistantError("unavailable");
  return value.premium;
}
export async function assistantBudgetStatus(tx: ActorDatabaseTransaction) {
  const [row] = await tx.execute<{ value: unknown }>(
    sql`select app.current_ai_budget_status() value`,
  );
  return assistantBudgetValue(row?.value);
}
export function assistantBudgetValue(value: unknown) {
  if (
    !assistantRecord(value) ||
    typeof value.state !== "string" ||
    !["premium-required", "unavailable", "ready", "exhausted"].includes(
      value.state,
    )
  )
    throw new AssistantError("unavailable");
  if (
    Object.keys(value).some((key) => !["state", "resetsAt"].includes(key)) ||
    (value.resetsAt !== undefined &&
      (typeof value.resetsAt !== "string" ||
        !Number.isFinite(Date.parse(value.resetsAt))))
  )
    throw new AssistantError("unavailable");
  return {
    state: value.state as string,
    ...(typeof value.resetsAt === "string" ? { resetsAt: value.resetsAt } : {}),
  };
}
export function createAssistantBudgetConnection(config: AssistantConfig) {
  const parsed = parseDatabaseUrl(config.workerUrl);
  return postgres(parsed.connectionString, {
    ssl: parsed.ssl,
    max: 1,
    prepare: false,
    connect_timeout: 5,
    connection: { statement_timeout: 5000 },
    onnotice() {},
  });
}
export type AssistantBudgetConnection = ReturnType<
  typeof createAssistantBudgetConnection
>;
export async function withAssistantBudget<T>(
  config: AssistantConfig,
  work: (db: postgres.Sql) => Promise<T>,
  connection?: postgres.Sql,
) {
  const db = connection ?? createAssistantBudgetConnection(config);
  try {
    const [role] =
      await db`select r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication
      or current_user<>session_user or exists(select 1 from pg_catalog.pg_roles other
        where other.rolname not in(session_user,'app_ai_budget_worker')
        and pg_catalog.pg_has_role(session_user,other.oid,'MEMBER')) unsafe,
      pg_catalog.pg_has_role(session_user,'app_ai_budget_worker','MEMBER') worker
      from pg_catalog.pg_roles r where r.rolname=session_user`;
    if (!role?.worker || role.unsafe) throw new AssistantError("unavailable");
    return await work(db);
  } catch (error) {
    throw error instanceof AssistantError
      ? error
      : new AssistantError("unavailable");
  } finally {
    if (!connection) await db.end({ timeout: 1 });
  }
}
export async function reserveAssistantBudget(
  config: AssistantConfig,
  actor: AuthorizedActor,
  operation: string,
  prepared: AssistantPrepared,
  provider: AssistantProvider,
  connection?: postgres.Sql,
): Promise<"admitted" | "recovered" | "limit" | "unavailable"> {
  return withAssistantBudget(
    config,
    async (db) => {
      const [terms] =
        await db`select app.ai_budget_policy_terms(${config.authority}::uuid,${config.policy}::uuid,${config.environment}) value`;
      const p = terms?.value;
      if (
        !assistantRecord(p) ||
        p.provider !== provider.id ||
        p.model !== provider.model ||
        !provider.acceptsCostBasis(p)
      )
        return "unavailable";
      const result = await db.begin(async (tx) => {
        await tx`select set_config('app.current_auth_user_id',${actor.authUserId},true),set_config('app.current_profile_id',${actor.profileId},true),set_config('app.current_run_id',${actor.runId},true),set_config('app.current_run_role',${actor.runRole},true)`;
        return tx`select app.reserve_ai_budget(${operation}::uuid,${config.authority}::uuid,${config.policy}::uuid,${config.environment},${prepared.inputLimit},${prepared.outputLimit}) value`;
      });
      const value = result[0]?.value;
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
export async function settleAssistantBudget(
  config: AssistantConfig,
  operation: string,
  usage: AssistantUsage | null,
  billing: AssistantProvider["billing"],
  connection?: postgres.Sql,
): Promise<boolean> {
  return withAssistantBudget(
    config,
    async (db) => {
      const payload = usage
        ? {
            final: true,
            provider: config.provider,
            model: config.model,
            tier: billing.tier,
            currency: billing.currency,
            requestId: usage.reference,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
          }
        : null;
      if (
        usage &&
        (usage.cachedInputTokens !== undefined ||
          usage.cacheWriteInputTokens !== undefined)
      ) {
        // A rolling deployment may still use the original SQL. Its complete
        // input count is a conservative fallback; never strand a valid charge
        // by sending new metadata to the old strict receipt shape.
        let supported = cacheMetadataSupport.get(db);
        if (supported === undefined) {
          const [schema] =
            await db`select to_regprocedure('app.settle_ai_budget_with_cache(uuid,uuid,jsonb)') is not null supported`;
          supported = schema?.supported === true;
          cacheMetadataSupport.set(db, supported);
        }
        if (supported) {
          const [row] =
            await db`select app.settle_ai_budget_with_cache(${operation}::uuid,${config.authority}::uuid,${db.json(
              {
                ...payload,
                cachedInputTokens: usage.cachedInputTokens ?? 0,
                cacheWriteInputTokens: usage.cacheWriteInputTokens ?? 0,
              },
            )}::jsonb) value`;
          return assistantRecord(row?.value) && row.value.state === "settled";
        }
      }
      const [row] =
        await db`select app.settle_ai_budget(${operation}::uuid,${config.authority}::uuid,${db.json(payload)}::jsonb) value`;
      return assistantRecord(row?.value) && row.value.state === "settled";
    },
    connection,
  );
}
