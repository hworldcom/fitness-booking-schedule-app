import "server-only";
import { AssistantError } from "./contracts";
import type { AssistantConfig } from "./config";
import { createSpeechAccess } from "./speech-access";
import type { SpeechAccessMeasure } from "./speech-timing";
import type { DatabaseConnection } from "@/server/db/client";
import { currentSpeechAccess } from "@/server/db/assistant/speech-access-repository";
import {
  withActorDatabaseContext,
  ActorContextRejectedError,
} from "@/server/db/authorization/repository";
import {
  verifiedAuthContext,
  verifiedProviderContext,
} from "@/server/auth/session";
import {
  currentApplicationIdentity,
  currentOrdinaryApplicationIdentity,
} from "@/server/identity/service";
import { assistantSharedBudgetStatus } from "@/server/db/assistant/shared-budget-repository";
import type { AssistantBudgetConnection } from "@/server/db/assistant/repository";
import type { AuthorizedActor } from "@/server/authorization/contracts";

export async function requestBudgetAccess(
  config: AssistantConfig,
  actor: AuthorizedActor,
  access: Awaited<ReturnType<typeof currentSpeechAccess>>,
  readiness: boolean,
  read = assistantSharedBudgetStatus,
) {
  if (!config.sharedBudget || !readiness) return access;
  return { ...access, budgetState: (await read(config, actor)).state };
}

// Borrowing changes connection ownership only. Context and identity are fresh
// on every call, and actor settings stay inside the existing transaction.
export function createRequestAccess(
  config: AssistantConfig,
  runtime: DatabaseConnection,
  options: {
    budgetReadiness?: boolean;
    measure?: SpeechAccessMeasure;
    budgetConnection?: AssistantBudgetConnection;
    combinedIdentityRead?: boolean;
    purpose?: "description" | "gym-description";
  } = {},
) {
  return createSpeechAccess(
    config,
    {
      context: options.combinedIdentityRead
        ? () => verifiedProviderContext()
        : () => verifiedAuthContext(runtime),
      identity: options.combinedIdentityRead
        ? (context) => currentOrdinaryApplicationIdentity(context, runtime)
        : (context) => currentApplicationIdentity(context.session, runtime),
      inspect: async (actor, initial) => {
        try {
          const readiness = initial && options.budgetReadiness !== false;
          const access = await withActorDatabaseContext(
            actor,
            (tx) =>
              currentSpeechAccess(tx, actor, readiness && !config.sharedBudget),
            runtime,
          );
          return requestBudgetAccess(config, actor, access, readiness, (c, a) =>
            assistantSharedBudgetStatus(c, a, options.budgetConnection),
          );
        } catch (error) {
          if (error instanceof ActorContextRejectedError)
            throw new AssistantError("denied");
          throw error;
        }
      },
      now: Date.now,
      measure: options.measure,
    },
    options.purpose,
  );
}
