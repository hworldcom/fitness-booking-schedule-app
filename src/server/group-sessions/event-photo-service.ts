import "server-only";
import { randomUUID } from "node:crypto";
import { isEventId } from "@/domain/event-banners";
import {
  COACH_BANNER_VARIANTS,
  isWebsiteRevision,
  type CoachBannerImage,
} from "@/domain/coach-website";
import {
  EVENT_PHOTO_SIZE,
  eventPhotosUrl,
  type EventPhotos,
  type EventPhotosResult,
  type EventPhotoSlot,
  type EventPhotoTarget,
} from "@/domain/event-photos";
import { profileImageStoragePath } from "@/profile-images/contracts";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import {
  EventPhotoError,
  eventPhotoRecord,
  publicCoachAppointmentCoverRecords,
  setEventPhotoRecord,
  type EventPhotoRecord,
} from "@/server/db/group-sessions/event-photo-repository";
import { withAuthorizedActor } from "@/server/authorization/service";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import {
  cleanupCoachBanner,
  readCurrentCoachBanner,
  storeAndAttachCoachBanner,
} from "@/server/coaches/banner-workflow";
import {
  InvalidCoachBannerError,
  normalizeEventPhoto,
} from "@/server/coaches/banner-normalization";
import { profileImageStorage } from "@/server/storage/profile-images";

const scope = "event-photo";
type PhotoView = "owner" | "public" | "community";
function validTarget(target: EventPhotoTarget) {
  return (
    isEventId(target.eventId) &&
    (target.appointment !== "linked" || !!target.gymId) &&
    (target.gymId === undefined || isEventId(target.gymId))
  );
}
function snapshot(
  target: EventPhotoTarget,
  record: EventPhotoRecord,
  view: PhotoView = "owner",
): EventPhotos {
  return {
    editable: record.editable,
    photos: record.photos.map(({ slot, revision, path }) => ({
      slot,
      revision,
      image: path
        ? {
            url: eventPhotosUrl(target, { slot: String(slot), v: String(revision), view }),
            width:
              view === "community" && slot === 0
                ? COACH_BANNER_VARIANTS.hero.width
                : EVENT_PHOTO_SIZE.width,
            height:
              view === "community" && slot === 0
                ? COACH_BANNER_VARIANTS.hero.height
                : EVENT_PHOTO_SIZE.height,
          }
        : null,
    })),
  };
}
async function owner<T>(
  target: EventPhotoTarget,
  work: (
    actor: AuthorizedActor,
    tx: ActorDatabaseTransaction,
    record: EventPhotoRecord,
  ) => Promise<T>,
) {
  if (!validTarget(target)) return { status: "invalid" as const };
  try {
    const result = await withAuthorizedActor(
      async (tx, actor) => {
        const record = await eventPhotoRecord(target, tx);
        if (!record) throw new EventPhotoError("forbidden");
        return work(actor, tx, record);
      },
      { rethrow: (error) => error instanceof EventPhotoError },
    );
    return result.status === "authorized"
      ? result.value
      : {
          status:
            result.status === "preview"
              ? ("forbidden" as const)
              : result.status,
        };
  } catch (error) {
    return {
      status:
        error instanceof EventPhotoError
          ? error.status
          : ("unavailable" as const),
    };
  }
}
export function currentEventPhotos(
  target: EventPhotoTarget,
): Promise<EventPhotosResult> {
  return owner(target, async (_actor, _tx, record) => ({
    status: "ready" as const,
    media: snapshot(target, record),
  }));
}
async function viewerRecord(
  target: EventPhotoTarget,
  view: "public" | "community",
) {
  if (view === "public") return eventPhotoRecord(target);
  if (target.gymId || target.appointment) return null;
  const result = await withAuthorizedActor((tx) =>
    eventPhotoRecord(target, tx, true),
  );
  return result.status === "authorized" ? result.value : null;
}

export async function visibleEventPhotos(
  target: EventPhotoTarget,
  view: "public" | "community" = "public",
) {
  if (!validTarget(target)) return null;
  try {
    const record = await viewerRecord(target, view);
    return record ? snapshot(target, record, view) : null;
  } catch {
    return null;
  }
}
export async function visibleActivityCover(
  target: EventPhotoTarget,
  view: "public" | "community" = "public",
) {
  const media = await visibleEventPhotos(target, view);
  return media?.photos.find(({ image }) => image)?.image ?? null;
}

export async function visibleCoachAppointmentCovers(
  ids: readonly string[],
): Promise<Readonly<Record<string, CoachBannerImage>>> {
  try {
    const rows = await publicCoachAppointmentCoverRecords(
      [...new Set(ids.filter(isEventId))].slice(0, 50),
    );
    return Object.fromEntries(rows.flatMap(({ id, media }) => {
      const cover = snapshot(
        { eventId: id, appointment: "owned" },
        media,
        "public",
      ).photos.find(({ slot }) => slot === 0)?.image;
      return cover ? [[id, cover] as const] : [];
    }));
  } catch {
    return {};
  }
}

export async function saveEventPhoto(
  target: EventPhotoTarget,
  slot: EventPhotoSlot,
  revision: number,
  input: Uint8Array | null,
): Promise<EventPhotosResult> {
  if (!isWebsiteRevision(revision) || (slot === 0 && !target.gymId && !target.appointment))
    return { status: "invalid" };
  const admitted = await owner(target, async (actor, _tx, record) =>
    record.editable &&
    (record.photos.find((photo) => photo.slot === slot)?.revision ?? 0) ===
      revision
      ? { status: "ready" as const, actor }
      : { status: "conflict" as const },
  );
  if (admitted.status !== "ready") return admitted;

  const attach = (path: string | null) =>
    owner(target, async (actor, tx) => {
      if (
        actor.authUserId !== admitted.actor.authUserId ||
        actor.profileId !== admitted.actor.profileId ||
        actor.runId !== admitted.actor.runId
      )
        return { status: "forbidden" as const };
      const previous = await setEventPhotoRecord(
        tx,
        target,
        slot,
        revision,
        path,
      );
      const record = await eventPhotoRecord(target, tx);
      if (!record) throw new Error("Missing saved photo state.");
      return {
        status: "saved" as const,
        value: snapshot(target, record),
        previousPaths: previous ? [previous] : [],
      };
    });

  if (input === null) {
    const result = await attach(null);
    if (result.status !== "saved") return result;
    return {
      status: "saved",
      media: result.value,
      cleanupPending: await cleanupCoachBanner(
        profileImageStorage,
        result.previousPaths,
        scope,
      ),
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = await normalizeEventPhoto(input);
  } catch (error) {
    return {
      status:
        error instanceof InvalidCoachBannerError ? "invalid" : "unavailable",
    };
  }
  const path = profileImageStoragePath(admitted.actor.profileId, randomUUID());
  const result = await storeAndAttachCoachBanner<EventPhotos>(
    profileImageStorage,
    [{ path, bytes }],
    () => attach(path),
    scope,
  );
  return result.status === "saved"
    ? {
        status: "saved",
        media: result.value,
        cleanupPending: result.cleanupPending,
      }
    : result;
}

export async function eventPhotoBytes(
  target: EventPhotoTarget,
  slot: EventPhotoSlot,
  revision: number,
  view: PhotoView,
) {
  if (!validTarget(target) || !isWebsiteRevision(revision))
    return { status: "not-found" as const };
  const reference = (record: EventPhotoRecord | null) => {
    const photo = record?.photos.find((item) => item.slot === slot);
    return photo
      ? { status: "ready" as const, path: photo.path, revision: photo.revision }
      : { status: "not-found" as const };
  };
  return readCurrentCoachBanner(
    revision,
    async () =>
      view === "owner"
        ? owner(target, async (_actor, _tx, record) => reference(record))
        : reference(await viewerRecord(target, view)),
    profileImageStorage,
    view === "community" && slot === 0 ? "event-banner" : scope,
  );
}
