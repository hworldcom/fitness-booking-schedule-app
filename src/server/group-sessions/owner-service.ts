import "server-only";
import { ownedSessionTypes } from "@/server/db/coaches/session-type-repository";
import {
  parseGroupSessionCommand,
  type GroupCursor,
} from "@/domain/group-sessions";
import type { CoachEventContext, OwnerMutation } from "@/events/contracts";
import { withAuthorizedActor } from "@/server/authorization/service";
import { currentActorProjection } from "@/server/db/authorization/repository";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import { currentOwnedCoachProfileRecord } from "@/server/db/coaches/repository";
import {
  groupSessionCommandRecord,
  groupSessionCreationCapabilities,
  GroupSessionConflictError,
} from "@/server/db/group-sessions/repository";
import { ownedEventBannerRecord } from "@/server/db/group-sessions/banner-repository";
import { eventPhotoRecord } from "@/server/db/group-sessions/event-photo-repository";
import { cleanupCoachBanner } from "@/server/coaches/banner-workflow";
import { profileImageStorage } from "@/server/storage/profile-images";

async function withOwner<T>(
  work: (
    tx: ActorDatabaseTransaction,
    context: CoachEventContext,
  ) => Promise<T>,
  expectedScope?: string,
) {
  try {
    const result = await withAuthorizedActor(
      async (tx, actor) => {
        const scope = `${actor.runId}:${actor.profileId}:${actor.authUserId}`;
        if (expectedScope !== undefined && expectedScope !== scope)
          return { status: "actor-changed" as const };
        const owner = await currentActorProjection(tx, actor);
        if (
          !["approved", "demo", "suspended"].includes(owner.coachAccess.status)
        )
          return { status: "forbidden" as const };
        const coach = await currentOwnedCoachProfileRecord(tx, actor);
        if (!coach) return { status: "forbidden" as const };
        const features = await groupSessionCreationCapabilities(tx);
        const context: CoachEventContext = {
          scope,
          identity: [owner.profileSlug, owner.runSlug, owner.role].join(":"),
          sessionTypes: await ownedSessionTypes(tx, actor, true),
          canDraft: ["approved", "demo"].includes(owner.coachAccess.status),
          supportsRecurring: features?.recurring === true,
          supportsCommunityAudience: features?.community === true,
          supportsEventTerms: features?.eventTerms === true,
          canPublish:
            coach.visibility === "visible" &&
            ["approved", "demo"].includes(owner.coachAccess.status),
          disciplines: coach.disciplines,
          locations: coach.locations
            .filter((location) => location.status === "active")
            .map((location) => ({
              id: location.id,
              name: location.publicName,
              label: location.location.label,
            })),
        };
        return {
          status: "ready" as const,
          context,
          value: await work(tx, context),
        };
      },
      { rethrow: (error) => error instanceof GroupSessionConflictError },
    );
    return result.status === "authorized"
      ? result.value
      : { status: result.status };
  } catch (error) {
    if (error instanceof GroupSessionConflictError)
      return { status: "conflict" as const };
    throw error;
  }
}
export async function ownerEventContext() {
  return withOwner(async () => null);
}
export async function ownedGroupEvents(after: GroupCursor | null) {
  if (!parseGroupSessionCommand({ action: "owner-list", args: { after } }))
    return { status: "invalid" as const };
  return withOwner((tx) =>
    groupSessionCommandRecord(tx, { action: "owner-list", args: { after } }),
  );
}
export async function ownedGroupEvent(
  id: string,
  after: GroupCursor | null = null,
) {
  if (!parseGroupSessionCommand({ action: "roster", args: { id, after } }))
    return { status: "invalid" as const };
  return withOwner(async (tx) => {
    // Owner-only roster authorization runs first. A public detail response never grants owner access.
    const roster = await groupSessionCommandRecord(tx, {
      action: "roster",
      args: { id, after },
    });
    const detail = await groupSessionCommandRecord(tx, {
      action: "detail",
      args: { id },
    });
    return { session: detail.session, roster };
  });
}
export async function changeOwnedGroupEvent(
  command: OwnerMutation,
  scope: string,
) {
  const parsed = parseGroupSessionCommand(command);
  if (
    !parsed ||
    ![
      "save-draft",
      "publish",
      "confirm",
      "cancel",
      "delete-draft",
      "approve-registration",
      "decline-registration",
    ].includes(parsed.action) ||
    typeof scope !== "string" ||
    !/^[a-f0-9:-]{100,160}$/i.test(scope)
  )
    return { status: "invalid" as const };
  const mutation = parsed as OwnerMutation;
  let bannerPaths: string[] = [];
  let galleryPaths: string[] = [];
  const result = await withOwner(async (tx, context) => {
    if (
      (mutation.action === "save-draft" &&
        (!context.canDraft ||
          (mutation.args.recurrence !== undefined &&
            !context.supportsRecurring) ||
          (mutation.args.audience !== undefined &&
            !context.supportsCommunityAudience) ||
          ((mutation.args.priceMode === "donation" ||
            mutation.args.maximumParticipants === null) &&
            !context.supportsEventTerms))) ||
      ([
        "publish",
        "confirm",
        "approve-registration",
        "decline-registration",
      ].includes(mutation.action) &&
        !context.canPublish)
    )
      return { outcome: "forbidden" as const };
    if (mutation.action === "delete-draft" && context.canDraft) {
      const banner = await ownedEventBannerRecord(tx, mutation.args.id);
      bannerPaths = [banner.card_path, banner.hero_path].filter(
        (path): path is string => path !== null,
      );
      // The gallery is optional and its lookup must not block draft deletion.
      // Isolate the lookup so an unavailable gallery cannot abort the parent transaction.
      const gallery = await tx.transaction((nested) =>
        eventPhotoRecord({ eventId: mutation.args.id }, nested),
      ).catch(() => null);
      galleryPaths = gallery?.photos.flatMap(({ path }) => path ? [path] : []) ?? [];
    }
    return groupSessionCommandRecord(tx, mutation);
  }, scope);
  if (result.status === "ready" && result.value.outcome === "deleted") {
    // Best effort after the deletion commits. Storage refuses to delete any
    // object that another current reference still uses, even after a race.
    await cleanupCoachBanner(profileImageStorage, bannerPaths, "event-banner");
    await cleanupCoachBanner(profileImageStorage, galleryPaths, "event-photo");
  }
  return result;
}
