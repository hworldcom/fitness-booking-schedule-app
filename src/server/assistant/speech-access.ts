import "server-only";
import type { ApplicationIdentitySnapshot } from "@/auth/identity-contracts";
import { isActorRole } from "@/auth/actor-contracts";
import type { VerifiedAuthContext } from "@/server/auth/session";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import { AssistantError, type AssistantPrincipal } from "./contracts";
import type { AssistantConfig } from "./config";
import { assistantPrincipal } from "./service";
import type { SpeechAccessMeasure } from "./speech-timing";

export type SpeechAccessPorts = {
  context(): Promise<VerifiedAuthContext>;
  identity(context: VerifiedAuthContext): Promise<ApplicationIdentitySnapshot>;
  inspect(
    actor: AuthorizedActor,
    readiness: boolean,
  ): Promise<{
    coachStatus: string;
    premium: boolean;
    budgetState?: string;
  }>;
  now(): number;
  measure?: SpeechAccessMeasure;
};

// Speech keeps this closure for one HTTP request. Chat creates a fresh one at
// every authorization gate while borrowing its request's client. Neither caches
// eligibility across requests or login sessions.
export function createSpeechAccess(
  config: AssistantConfig,
  ports: SpeechAccessPorts,
  purpose: "assistant" | "description" | "gym-description" = "assistant",
) {
  const measure: SpeechAccessMeasure =
    ports.measure ?? ((_name, work) => work());
  let context: VerifiedAuthContext | undefined,
    principal: AssistantPrincipal | undefined,
    state: "ready" | "exhausted" | "unavailable" = "unavailable";
  const live = (value: VerifiedAuthContext) => {
    if (value.session.status !== "signed-in" || !value.authSessionId)
      throw new AssistantError(
        value.session.status === "unavailable" ? "unavailable" : "denied",
      );
    if (
      value.session.expiresAt !== null &&
      value.session.expiresAt * 1000 <= ports.now()
    )
      throw new AssistantError("denied");
    return value.session;
  };
  const owned = (value: AssistantPrincipal) => {
    if (!principal || value !== principal) throw new AssistantError("denied");
    return principal;
  };
  const authorizeWorkspace = (
    actor: AuthorizedActor,
    access: Awaited<ReturnType<SpeechAccessPorts["inspect"]>>,
    expected?: string,
  ) => {
    if (
      purpose !== "assistant" &&
      (!access.premium || !config.profiles.includes(actor.profileId))
    )
      throw new AssistantError("denied");
    const value = assistantPrincipal(
      config,
      actor,
      access.coachStatus,
      expected,
      purpose === "description"
        ? "coach"
        : purpose === "gym-description"
          ? "athlete"
          : undefined,
    );
    if (!value) throw new AssistantError("denied");
    return value;
  };
  return {
    async authorize(expected?: string) {
      if (context) throw new AssistantError("invalid");
      context = await measure("initial-auth", () => ports.context());
      const session = live(context),
        verified = context,
        identity = await measure("initial-identity", () =>
          ports.identity(verified),
        );
      if (identity.status !== "enrolled" || !isActorRole(identity.role))
        throw new AssistantError(
          identity.status === "unavailable" ? "unavailable" : "denied",
        );
      const actor: AuthorizedActor = Object.freeze({
        authUserId: session.subject,
        profileId: identity.profile.id,
        runId: identity.demoRun.id,
        runRole: identity.role,
      });
      const access = await measure("initial-access", () =>
        ports.inspect(actor, true),
      );
      principal = Object.freeze(authorizeWorkspace(actor, access, expected));
      state =
        access.budgetState === "ready"
          ? "ready"
          : access.budgetState === "exhausted"
            ? "exhausted"
            : "unavailable";
      return principal;
    },
    async ready(value: AssistantPrincipal) {
      owned(value);
      return state;
    },
    async revalidate(value: AssistantPrincipal) {
      const current = owned(value);
      if (!context) throw new AssistantError("denied");
      const fresh = await measure("playback-auth", () => ports.context()),
        session = live(fresh),
        original = context.session;
      if (original.status !== "signed-in") throw new AssistantError("denied");
      if (
        session.subject !== original.subject ||
        fresh.authSessionId !== context.authSessionId
      )
        throw new AssistantError("denied");
      // A new default identity must not reuse an older still-active membership.
      const identity = await measure("playback-identity", () =>
        ports.identity(fresh),
      );
      if (identity.status === "unavailable")
        throw new AssistantError("unavailable");
      if (
        identity.status !== "enrolled" ||
        identity.profile.id !== current.actor.profileId ||
        identity.demoRun.id !== current.actor.runId ||
        identity.role !== current.actor.runRole
      )
        throw new AssistantError("denied");
      const access = await measure("playback-access", () =>
        ports.inspect(current.actor, false),
      );
      authorizeWorkspace(current.actor, access, current.scope);
      return current;
    },
  };
}
