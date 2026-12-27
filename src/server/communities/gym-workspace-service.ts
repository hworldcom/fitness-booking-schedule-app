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
  gymClassDetailRecord,
  gymClassHistoryRecord,
  gymClassReservationRecord,
  gymClassRosterRecord,
  gymTeamInvitationRecord,
  gymWorkspaceRecord,
  mutateGymWorkspaceRecord,
  publicGymActivitiesRecord,
  publicCoachGymClassRecords,
  respondToGymInvitationRecord,
} from "@/server/db/communities/gym-workspace-repository";

export async function currentGymWorkspace(
  classId?: string,
  includeManagedAppointments = false,
) {
  return withAuthorizedActor(async (tx, actor) => {
    const workspace = await gymWorkspaceRecord(tx, includeManagedAppointments);
    if (!workspace) return null;
    const identity = await currentActorProjection(tx, actor);
    const roster =
      classId && isCanonicalUuid(classId)
        ? await gymClassRosterRecord(tx, workspace.id, classId)
        : null;
    return {
      workspace,
      roster,
      actorIdentity: [
        identity.profileSlug,
        identity.runSlug,
        identity.role,
      ].join(":"),
      scope: authorizedActorScope(actor),
    };
  });
}

export async function gymClassBooking(gymId: string, classId: string) {
  if (!isCanonicalUuid(gymId) || !isCanonicalUuid(classId))
    return { status: "not-found" as const };
  const signedIn = await withAuthorizedActor(async (tx, actor) => {
    const detail = await gymClassDetailRecord(gymId, classId, tx);
    if (!detail) return null;
    const identity = await currentActorProjection(tx, actor);
    return {
      detail,
      scope: authorizedActorScope(actor),
      actorIdentity: [
        identity.profileSlug,
        identity.runSlug,
        identity.role,
      ].join(":"),
    };
  });
  if (signedIn.status === "authorized")
    return signedIn.value
      ? { ...signedIn, value: signedIn.value }
      : { status: "not-found" as const };
  if (signedIn.status === "unavailable")
    return { status: "unavailable" as const };
  try {
    const detail = await gymClassDetailRecord(gymId, classId);
    return detail
      ? {
          status: "public" as const,
          detail,
          signIn: signedIn.status !== "forbidden",
        }
      : { status: "not-found" as const };
  } catch {
    return { status: "unavailable" as const };
  }
}

export async function saveGymClassReservation(
  scope: string,
  gymId: string,
  classId: string,
  reservationId: string,
  intent: "reserve" | "cancel",
  revision: number | null,
  priorId: string | null,
) {
  if (
    ![gymId, classId, reservationId].every(isCanonicalUuid) ||
    (priorId !== null && !isCanonicalUuid(priorId)) ||
    (intent !== "reserve" && intent !== "cancel") ||
    (intent === "reserve" &&
      (revision === null || !Number.isSafeInteger(revision) || revision < 1))
  )
    return { status: "forbidden" as const };
  return withAuthorizedActor((tx, actor) => {
    if (authorizedActorScope(actor) !== scope)
      throw new ActorContextRejectedError();
    return gymClassReservationRecord(
      tx,
      gymId,
      classId,
      reservationId,
      intent,
      revision,
      priorId,
    );
  });
}

export function currentGymClassBookings(after: string | null) {
  return withAuthorizedActor(async (tx, actor) => {
    if (after !== null && !isCanonicalUuid(after)) return null;
    const history = await gymClassHistoryRecord(tx, after);
    if (!history) return null;
    const identity = await currentActorProjection(tx, actor);
    return {
      history,
      actorIdentity: [
        identity.profileSlug,
        identity.runSlug,
        identity.role,
      ].join(":"),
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

export async function publicCoachGymSchedule(profileId: string) {
  try {
    const classes = await publicCoachGymClassRecords(profileId);
    return { status: "ready" as const, classes };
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
