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
import { verifiedAuthContext } from "@/server/auth/session";
import { currentApplicationIdentity } from "@/server/identity/service";

// Borrowing changes connection ownership only. Context and identity are fresh
// on every call, and actor settings stay inside the existing transaction.
export function createRequestAccess(
  config: AssistantConfig,
  runtime: DatabaseConnection,
  options: { budgetReadiness?: boolean; measure?: SpeechAccessMeasure } = {},
) {
  return createSpeechAccess(config, {
    context: () => verifiedAuthContext(runtime),
    identity: (context) => currentApplicationIdentity(context.session, runtime),
    inspect: async (actor, initial) => {
      try {
        return await withActorDatabaseContext(
          actor,
          (tx) =>
            currentSpeechAccess(
              tx,
              actor,
              initial && options.budgetReadiness !== false,
            ),
          runtime,
        );
      } catch (error) {
        if (error instanceof ActorContextRejectedError)
          throw new AssistantError("denied");
        throw error;
      }
    },
    now: Date.now,
    measure: options.measure,
  });
}
