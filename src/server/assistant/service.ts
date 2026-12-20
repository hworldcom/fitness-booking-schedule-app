import "server-only";
import { createHmac } from "node:crypto";
import { withAuthorizedActor } from "@/server/authorization/service";
import { currentActorProjection } from "@/server/db/authorization/repository";
import {
  assistantBudgetStatus,
  reserveAssistantBudget,
  settleAssistantBudget,
} from "@/server/db/assistant/repository";
import {
  AssistantError,
  type AssistantDependencies,
  type AssistantPrincipal,
} from "./contracts";
import { assistantConfig, type AssistantConfig } from "./config";
import { assistantVoiceConfig } from "./voice-config";
import { assistantSpeechConfig } from "./speech-config";
import { openAIProvider } from "./providers/openai";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import { stageOneTools, stageOnePending } from "./stage-one";
import { assistantSharedBudgetStatus } from "@/server/db/assistant/shared-budget-repository";
import type { WorkspaceView } from "@/auth/workspace-view";

function workspacePrincipal(
  config: AssistantConfig,
  actor: AuthorizedActor,
  workspace: WorkspaceView,
): AssistantPrincipal {
  const identity = [
    actor.authUserId,
    actor.profileId,
    actor.runId,
    actor.runRole,
  ];
  // Keep the existing coach scope so updates do not strand pending commands.
  if (workspace === "athlete") identity.push(workspace);
  const scope = createHmac("sha256", Buffer.from(config.scopeKey, "base64"))
    .update(JSON.stringify(identity))
    .digest("hex");
  return workspace === "athlete"
    ? { actor, scope, workspace }
    : { actor, scope };
}

export function assistantPrincipal(
  config: AssistantConfig,
  actor: AuthorizedActor,
  coachStatus: string,
  expected?: string,
  workspace?: WorkspaceView,
): AssistantPrincipal | null {
  if (workspace !== "athlete" && ["approved", "demo"].includes(coachStatus)) {
    const coach = workspacePrincipal(config, actor, "coach");
    if (expected === undefined || coach.scope === expected) return coach;
  }
  if (workspace === "coach") return null;
  const athlete = workspacePrincipal(config, actor, "athlete");
  return expected === undefined || athlete.scope === expected ? athlete : null;
}

export function assistantCommand(
  config: Pick<AssistantConfig, "scopeKey">,
  scope: string,
  turnId: string,
  step: string,
) {
  const digest = createHmac("sha256", Buffer.from(config.scopeKey, "base64"))
    .update(JSON.stringify([scope, turnId, step]))
    .digest()
    .subarray(0, 16);
  digest[6] = (digest[6] & 15) | 64;
  digest[8] = (digest[8] & 63) | 128;
  const h = digest.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
async function authorize(
  config: AssistantConfig,
  expected?: string,
): Promise<AssistantPrincipal> {
  const result = await withAuthorizedActor(async (tx, actor) => {
    const projection = await currentActorProjection(tx, actor);
    return assistantPrincipal(
      config,
      actor,
      projection.coachAccess.status,
      expected,
    );
  });
  if (result.status !== "authorized" || !result.value)
    throw new AssistantError(
      result.status === "unavailable" || result.status === "preview"
        ? "unavailable"
        : "denied",
    );
  return result.value;
}
export function assistantDependencies(
  config: AssistantConfig,
): AssistantDependencies {
  return {
    authorize: (scope) => authorize(config, scope),
    provider: () => openAIProvider(config.key),
    command: (principal, turn, step) =>
      assistantCommand(config, principal.scope, turn, step),
    reserve: (principal, operation, prepared, provider) =>
      reserveAssistantBudget(
        config,
        principal.actor,
        operation,
        prepared,
        provider,
      ),
    settle: (operation, usage, provider) =>
      settleAssistantBudget(config, operation, usage, provider.billing),
    tools: stageOneTools(),
  };
}
// Only coach scope can read the coach command journal.
export async function assistantPending(config: AssistantConfig, scope: string) {
  const result = await withAuthorizedActor(
    async (tx, actor) => {
      const projection = await currentActorProjection(tx, actor);
      return assistantPendingForActor(
        config,
        actor,
        projection.coachAccess.status,
        scope,
        (principal) => stageOnePending(tx, principal),
      );
    },
    { rethrow: (error) => error instanceof AssistantError },
  );
  if (result.status !== "authorized")
    throw new AssistantError(
      result.status === "unavailable" || result.status === "preview"
        ? "unavailable"
        : "denied",
    );
  return result.value;
}
export async function assistantPendingForActor(
  config: AssistantConfig,
  actor: AuthorizedActor,
  coachStatus: string,
  expectedScope: string,
  read: (
    principal: AssistantPrincipal,
  ) => Promise<import("@/domain/assistant").AssistantToolResult | null>,
) {
  const principal = assistantPrincipal(
    config,
    actor,
    coachStatus,
    expectedScope,
  );
  if (!principal) throw new AssistantError("denied");
  return {
    scope: principal.scope,
    pending: principal.workspace === "athlete" ? null : await read(principal),
  };
}
export async function assistantStatus(
  recover = false,
  workspace?: WorkspaceView,
) {
  const config = assistantConfig();
  if (!config) return { state: "unavailable" };
  try {
    const result = await withAuthorizedActor(
      async (tx, actor) => {
        const projection = await currentActorProjection(tx, actor);
        return assistantStatusForActor(
          config,
          actor,
          projection.coachAccess.status,
          workspace,
          () =>
            config.sharedBudget
              ? assistantSharedBudgetStatus(config, actor)
              : assistantBudgetStatus(tx),
          recover ? (principal) => stageOnePending(tx, principal) : undefined,
        );
      },
      { rethrow: (error) => recover && error instanceof AssistantError },
    );
    return result.status === "authorized"
      ? {
          ...result.value,
          ...("scope" in result.value
            ? {
                capabilities: {
                  voiceInput: !!assistantVoiceConfig(),
                  cloudSpeech: !!assistantSpeechConfig(),
                },
              }
            : {}),
        }
      : {
          state:
            result.status === "signed-out"
              ? "sign-in-required"
              : result.status === "forbidden"
                ? "denied"
                : "unavailable",
          ...(recover &&
          (result.status === "unavailable" || result.status === "preview")
            ? { recovery: "unavailable" }
            : {}),
        };
  } catch (error) {
    return {
      state:
        recover && error instanceof AssistantError && error.code === "denied"
          ? "denied"
          : "unavailable",
      ...(recover ? { recovery: "unavailable" } : {}),
    };
  }
}

// Own-account eligibility is separate from paid readiness. All reads share
// the same authenticated transaction; no provider work runs inside it.
export async function assistantStatusForActor(
  config: AssistantConfig,
  actor: AuthorizedActor,
  coachStatus: string,
  workspace: WorkspaceView | undefined,
  budget: () => Promise<{ state: string; resetsAt?: string }>,
  pending?: (
    principal: AssistantPrincipal,
  ) => Promise<import("@/domain/assistant").AssistantToolResult | null>,
) {
  const principal = assistantPrincipal(
    config,
    actor,
    coachStatus,
    undefined,
    workspace,
  );
  if (!principal) return { state: "denied" };
  return {
    ...(await budget()),
    scope: principal.scope,
    ...(pending
      ? {
          pending:
            principal.workspace === "athlete" ? null : await pending(principal),
        }
      : {}),
  };
}

// Best-effort process pressure control, never the shared spending authority.
const active = new Map<
  string,
  { started: number; count: number; running: boolean }
>();
export function assistantPressure(scope: string, now = Date.now()): () => void {
  for (const [key, value] of active)
    if (!value.running && now - value.started >= 60000) active.delete(key);
  const entry = active.get(scope) ?? { started: now, count: 0, running: false };
  if (
    (active.size >= 512 && !active.has(scope)) ||
    entry.running ||
    entry.count >= 6
  )
    throw new AssistantError("limit");
  entry.count++;
  entry.running = true;
  active.set(scope, entry);
  return () => {
    entry.running = false;
  };
}
