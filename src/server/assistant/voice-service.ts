import "server-only";
import { AssistantError } from "./contracts";
import { assistantCommand } from "./service";
import type { VoiceConfig } from "./voice-config";
import type { VoiceDependencies } from "./voice-contracts";
import {
  audioTerms,
  reserveAudioBudget,
  settleAudioBudget,
} from "@/server/db/assistant/audio-repository";
import { createAssistantBudgetConnection } from "@/server/db/assistant/repository";
import { createDatabaseConnection } from "@/server/db/client";
import { applicationAccessMode } from "@/server/authorization/env";
import { assistantResponse } from "./http";
import { createRequestAccess } from "./request-access";
import { createSpeechTiming, type SpeechTimingRecord } from "./speech-timing";
import { openAITranscription } from "./providers/openai-transcription";

export async function withVoiceDependencies(
  config: VoiceConfig,
  work: (
    deps: VoiceDependencies,
    timing: ReturnType<typeof createSpeechTiming>,
  ) => Promise<Response>,
  kind: "voice-status" | "transcription" = "transcription",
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
    const access = createRequestAccess(config.assistant, runtime, {
      measure: timing.measure,
      budgetConnection: worker,
    });
    response = await work(
      {
        ...access,
        ready: async (principal) => {
          const state = await access.ready(principal);
          if (state !== "ready") return state;
          // POST's reservation checks current role and terms before admission.
          // GET still verifies full speech readiness without reserving budget.
          if (kind === "transcription") return "ready";
          return (await audioTerms(config, worker)) ? "ready" : "unavailable";
        },
        operation: (principal, requestId) =>
          assistantCommand(
            config.assistant,
            principal.scope,
            requestId,
            "voice:transcribe",
          ),
        reserve: (principal, operation, digest, duration) =>
          reserveAudioBudget(
            config,
            principal,
            operation,
            digest,
            duration,
            worker,
          ),
        settle: (operation, usage) =>
          settleAudioBudget(config, operation, usage, worker),
        transcribe: openAITranscription(config.assistant.key),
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
      console.warn("assistant-voice-close-failed");
    if (response) timing.attach(response);
    try {
      console.info(
        "assistant-voice-timing",
        JSON.stringify({
          kind,
          outcome: record?.outcome ?? "unavailable",
          ...timing.snapshot(),
        }),
      );
    } catch {}
  }
}
