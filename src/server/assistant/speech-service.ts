import "server-only";
import { AssistantError } from "./contracts";
import { assistantCommand } from "./service";
import type { SpeechConfig } from "./speech-config";
import type { SpeechDependencies } from "./speech-contracts";
import {
  speechTerms,
  reserveSpeechBudget,
  settleSpeechBudget,
} from "@/server/db/assistant/speech-repository";
import {
  assistantPremium,
  assistantBudgetStatus,
  createAssistantBudgetConnection,
} from "@/server/db/assistant/repository";
import { createDatabaseConnection } from "@/server/db/client";
import {
  withActorDatabaseContext,
  currentActorProjection,
  ActorContextRejectedError,
} from "@/server/db/authorization/repository";
import { verifiedAuthContext } from "@/server/auth/session";
import { currentApplicationIdentity } from "@/server/identity/service";
import { applicationAccessMode } from "@/server/authorization/env";
import { assistantResponse } from "./http";
import { createSpeechAccess } from "./speech-access";
import { createSpeechTiming, type SpeechTimingRecord } from "./speech-timing";
import { openAISpeech } from "./providers/openai-speech";

export async function withSpeechDependencies(
  config: SpeechConfig,
  work: (
    deps: SpeechDependencies,
    timing: ReturnType<typeof createSpeechTiming>,
  ) => Promise<Response>,
  kind: "status" | "synthesis" = "synthesis",
  clients = {
    runtime: createDatabaseConnection,
    budget: createAssistantBudgetConnection,
    available: () => applicationAccessMode() === "database",
  },
) {
  if (!clients.available())
    return assistantResponse({ state: "unavailable" }, 503);
  let record: SpeechTimingRecord | undefined, response: Response | undefined;
  const timing = createSpeechTiming(kind, {
    now: () => performance.now(),
    report: (value) => {
      record = value;
    },
  });
  const runtime = clients.runtime();
  let budget: ReturnType<typeof createAssistantBudgetConnection> | undefined;
  try {
    const worker = clients.budget(config.assistant);
    budget = worker;
    const access = createSpeechAccess(config.assistant, {
      context: () => verifiedAuthContext(runtime),
      identity: (context) =>
        currentApplicationIdentity(context.session, runtime),
      inspect: async (actor, readiness) => {
        try {
          return await withActorDatabaseContext(
            actor,
            async (tx) => {
              const projection = await currentActorProjection(tx, actor),
                premium = await assistantPremium(tx);
              return {
                coachStatus: projection.coachAccess.status,
                premium,
                ...(readiness
                  ? { budgetState: (await assistantBudgetStatus(tx)).state }
                  : {}),
              };
            },
            runtime,
          );
        } catch (error) {
          if (error instanceof ActorContextRejectedError)
            throw new AssistantError("denied");
          throw error;
        }
      },
      now: Date.now,
    });
    response = await work(
      {
        ...access,
        ready: async (principal) => {
          const state = await access.ready(principal);
          if (state !== "ready") return state;
          return (await speechTerms(config, worker)) ? "ready" : "unavailable";
        },
        operation: (principal, requestId) =>
          assistantCommand(
            config.assistant,
            principal.scope,
            requestId,
            "speech:synthesize",
          ),
        reserve: (principal, operation, digest) =>
          reserveSpeechBudget(config, principal, operation, digest, worker),
        settle: (operation, usage) =>
          settleSpeechBudget(config, operation, usage, worker),
        synthesize: openAISpeech(config.assistant.key),
      },
      timing,
    );
    return response;
  } catch (error) {
    // HTTP transports handle operation outcomes; this only covers setup failure.
    const code = error instanceof AssistantError ? error.code : "unavailable";
    timing.report(code);
    response = assistantResponse(
      { state: code },
      code === "denied" ? 403 : 503,
    );
    return response;
  } finally {
    // No transaction spans provider I/O. These two clients never escape this request.
    timing.mark("connections-close");
    const closed = await Promise.allSettled([
      runtime.queryClient.end({ timeout: 1 }),
      budget?.end({ timeout: 1 }),
    ]);
    if (closed.some((value) => value.status === "rejected"))
      console.warn("assistant-speech-close-failed");
    if (response) timing.attach(response);
    try {
      console.info(
        "assistant-speech-timing",
        JSON.stringify({
          kind,
          outcome: record?.outcome ?? "unavailable",
          ...timing.snapshot(),
        }),
      );
    } catch {}
  }
}
