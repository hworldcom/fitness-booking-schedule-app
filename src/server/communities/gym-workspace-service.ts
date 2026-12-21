import "server-only";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import type { GymCommand } from "@/domain/gym-workspace";
import { authorizedActorScope } from "@/server/authorization/contracts";
import { withAuthorizedActor } from "@/server/authorization/service";
import {
  ActorContextRejectedError,
  currentActorProjection,
} from "@/server/db/authorization/repository";
import {
  gymTeamInvitationRecord,
  gymWorkspaceRecord,
  mutateGymWorkspaceRecord,
  publicGymActivitiesRecord,
  respondToGymInvitationRecord,
} from "@/server/db/communities/gym-workspace-repository";

export async function currentGymWorkspace() {
  return withAuthorizedActor(async (tx, actor) => {
    const workspace = await gymWorkspaceRecord(tx);
    if (!workspace) return null;
    const identity = await currentActorProjection(tx, actor);
    return {
      workspace,
      actorIdentity: [
        identity.profileSlug,
        identity.runSlug,
        identity.role,
      ].join(":"),
      scope: authorizedActorScope(actor),
    };
  });
}

export async function publicGymActivities(id: string) {
  if (!isCanonicalUuid(id)) return { status: "not-found" as const };
  try {
    const activities = await publicGymActivitiesRecord(id);
    return activities
      ? { status: "ready" as const, activities }
      : { status: "not-found" as const };
  } catch {
    return { status: "unavailable" as const };
  }
}

function gymMutationFailure(
  error: unknown,
): "conflict" | "forbidden" | "invalid" | null {
  for (
    let depth = 0;
    error && typeof error === "object" && depth < 8;
    depth++
  ) {
    if ("code" in error) {
      if (error.code === "40001" || error.code === "23505") return "conflict";
      if (error.code === "42501") return "forbidden";
      if (
        ["22007", "22008", "22023", "23502", "23514"].includes(
          String(error.code),
        )
      )
        return "invalid";
    }
    error = "cause" in error ? error.cause : null;
  }
  return null;
}

export async function saveGymWorkspace(
  scope: string,
  gymId: string,
  requestId: string,
  command: GymCommand,
) {
  if (!isCanonicalUuid(gymId) || !isCanonicalUuid(requestId))
    return { status: "invalid" as const };
  try {
    return await withAuthorizedActor(
      (tx, actor) => {
        if (authorizedActorScope(actor) !== scope)
          throw new ActorContextRejectedError();
        return mutateGymWorkspaceRecord(tx, gymId, requestId, command);
      },
      { rethrow: (error) => gymMutationFailure(error) !== null },
    );
  } catch (error) {
    return { status: gymMutationFailure(error) ?? "unavailable" } as const;
  }
}

export function currentGymTeamInvitation(token: string) {
  return withAuthorizedActor(async (tx, actor) => {
    const invitation = await gymTeamInvitationRecord(tx, token);
    if (!invitation) return null;
    const identity = await currentActorProjection(tx, actor);
    return {
      invitation,
      actorIdentity: [
        identity.profileSlug,
        identity.runSlug,
        identity.role,
      ].join(":"),
      scope: authorizedActorScope(actor),
    };
  });
}

export async function respondToGymInvitation(
  scope: string,
  token: string,
  accepted: boolean,
) {
  if (!isCanonicalUuid(token)) return { status: "invalid" as const };
  try {
    return await withAuthorizedActor(
      (tx, actor) => {
        if (authorizedActorScope(actor) !== scope)
          throw new ActorContextRejectedError();
        return respondToGymInvitationRecord(tx, token, accepted);
      },
      { rethrow: (error) => gymMutationFailure(error) !== null },
    );
  } catch (error) {
    return { status: gymMutationFailure(error) ?? "unavailable" } as const;
  }
}
