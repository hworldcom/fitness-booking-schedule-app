import "server-only";
import { AssistantError } from "./contracts";
import type { AssistantConfig } from "./config";
import { assistantDependencies } from "./service";
import { createSpeechAccess as createAssistantAccess } from "./speech-access";
import { createDatabaseConnection } from "@/server/db/client";
import {
  createAssistantBudgetConnection,
  reserveAssistantBudget,
  settleAssistantBudget,
} from "@/server/db/assistant/repository";
import { currentSpeechAccess } from "@/server/db/assistant/speech-access-repository";
import {
  withActorDatabaseContext,
  ActorContextRejectedError,
} from "@/server/db/authorization/repository";
import { verifiedAuthContext } from "@/server/auth/session";
import { currentApplicationIdentity } from "@/server/identity/service";
import { applicationAccessMode } from "@/server/authorization/env";

// Clients live through stream completion and independent settlement. Every
// remaining authorization gate creates fresh verified context on the same client.
export async function createAssistantRequest(
  config: AssistantConfig,
  clients = {
    runtime: createDatabaseConnection,
    budget: createAssistantBudgetConnection,
    available: () => applicationAccessMode() === "database",
  },
) {
  if (!clients.available()) throw new AssistantError("unavailable");
  const runtime = clients.runtime();
  let worker: ReturnType<typeof createAssistantBudgetConnection> | undefined,
    closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    const results = await Promise.allSettled([
      runtime.queryClient.end({ timeout: 1 }),
      worker?.end({ timeout: 1 }),
    ]);
    if (results.some((r) => r.status === "rejected"))
      console.warn("assistant-message-close-failed");
  };
  try {
    const budget = clients.budget(config);
    worker = budget;
    const base = assistantDependencies(config);
    return {
      close,
      dependencies: {
        ...base,
        authorize: (scope?: string) =>
          createAssistantAccess(config, {
            context: () => verifiedAuthContext(runtime),
            identity: (context) =>
              currentApplicationIdentity(context.session, runtime),
            inspect: async (actor) => {
              try {
                return await withActorDatabaseContext(
                  actor,
                  (tx) => currentSpeechAccess(tx, actor, false),
                  runtime,
                );
              } catch (error) {
                if (error instanceof ActorContextRejectedError)
                  throw new AssistantError("denied");
                throw error;
              }
            },
            now: Date.now,
          }).authorize(scope),
        reserve: (principal, operation, prepared, provider) =>
          reserveAssistantBudget(
            config,
            principal.actor,
            operation,
            prepared,
            provider,
            budget,
          ),
        settle: (operation, usage, provider) =>
          settleAssistantBudget(
            config,
            operation,
            usage,
            provider.billing,
            budget,
          ),
      } satisfies ReturnType<typeof assistantDependencies>,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
