import "server-only";
import type { CoachPublicGyms } from "@/coaches/public-website";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import type { CoachBannerImage } from "@/domain/coach-website";
import type { EventPhotoTarget } from "@/domain/event-photos";
import type {
  CoachGymClass,
  GymCommand,
  PublicGymActivities,
} from "@/domain/gym-workspace";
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
import { visibleActivityCover } from "@/server/group-sessions/event-photo-service";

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

export async function publicGymProfileActivityCovers(
  gymId: string,
  activities: PublicGymActivities,
) {
  const targets: EventPhotoTarget[] = [
    ...(activities.events ?? []).map(({ id }) => ({ gymId, eventId: id })),
    ...activities.appointments.map(({ id }) => ({
      gymId,
      eventId: id,
      appointment: "linked" as const,
    })),
  ];
  const events = new Map<string, CoachBannerImage>();
  const appointments = new Map<string, CoachBannerImage>();
  for (let offset = 0; offset < targets.length; offset += 4) {
    await Promise.all(
      targets.slice(offset, offset + 4).map(async (target) => {
        const cover = await visibleActivityCover(target);
        if (cover) {
          const covers = target.appointment ? appointments : events;
          covers.set(target.eventId, cover);
        }
      }),
    );
  }
  return { events, appointments };
}

export async function publicGymCommunityCover(
  gymId: string,
  activities: {
    classes: readonly Pick<CoachGymClass, "id" | "startsAt">[];
    events?: readonly Pick<CoachGymClass, "id" | "startsAt">[];
  },
) {
  const upcoming = [...activities.classes, ...(activities.events ?? [])]
    .sort(
      (a, b) =>
        Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id),
    )
    .slice(0, 3);
  for (const { id: eventId } of upcoming) {
    const cover = await visibleActivityCover({ gymId, eventId });
    if (cover) return cover;
  }
  return null;
}

export async function publicCoachGymSchedule(
  profileId: string,
): Promise<CoachPublicGyms> {
  try {
    const classes = await publicCoachGymClassRecords(profileId);
    const byGym = new Map<string, CoachGymClass[]>();
    for (const lesson of classes) {
      const existing = byGym.get(lesson.gymId);
      if (existing) existing.push(lesson);
      else byGym.set(lesson.gymId, [lesson]);
    }
    const venues = [...byGym.values()];
    const gyms = [];
    for (let offset = 0; offset < venues.length; offset += 4) {
      const batch = await Promise.all(
        venues.slice(offset, offset + 4).map(async (classes) => {
          const { gymId: id, gymName: name } = classes[0];
          const cover = await publicGymCommunityCover(id, { classes });
          return { id, name, classes, cover };
        }),
      );
      gyms.push(...batch);
    }
    return { status: "ready", gyms };
  } catch {
    return { status: "unavailable" };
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
