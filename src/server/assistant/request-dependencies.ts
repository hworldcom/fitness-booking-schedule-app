import "server-only";
import { AssistantError, type AssistantPrincipal } from "./contracts";
import type { AssistantConfig } from "./config";
import { assistantDependencies } from "./service";
import { createRequestAccess } from "./request-access";
import { createDatabaseConnection } from "@/server/db/client";
import {
  createAssistantBudgetConnection,
  reserveAssistantBudget,
  settleAssistantBudget,
  withAssistantBudget,
} from "@/server/db/assistant/repository";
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
  access: "message" | "description" | "gym-description" = "message",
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
    const descriptionAccess =
      access !== "message"
        ? createRequestAccess(config, runtime, {
            budgetReadiness: false,
            combinedIdentityRead: true,
            purpose: access,
          })
        : null;
    let descriptionPrincipal: AssistantPrincipal | undefined;
    return {
      close,
      checkBudgetWorker: () =>
        withAssistantBudget(config, async () => {}, budget),
      dependencies: {
        ...base,
        authorize: async (scope?: string) => {
          if (!descriptionAccess)
            return createRequestAccess(config, runtime, {
              budgetReadiness: false,
            }).authorize(scope);
          if (scope === undefined) {
            descriptionPrincipal = await descriptionAccess.authorize();
            return descriptionPrincipal;
          }
          if (scope !== descriptionPrincipal?.scope)
            throw new AssistantError("denied");
          return descriptionAccess.revalidate(descriptionPrincipal);
        },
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

export function createBookingDescriptionRequest(
  config: AssistantConfig,
  host: "coach" | "gym" = "coach",
) {
  return createAssistantRequest(
    config,
    undefined,
    host === "gym" ? "gym-description" : "description",
  );
}
