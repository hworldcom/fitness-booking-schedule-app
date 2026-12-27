import "server-only";
import { sql } from "drizzle-orm";
import type { EventPhotoSlot, EventPhotoTarget } from "@/domain/event-photos";
import { isEventPhotoSlot } from "@/domain/event-photos";
import { isWebsiteRevision } from "@/domain/coach-website";
import { isOwnedProfileImageStoragePath } from "@/profile-images/contracts";
import type { ActorDatabaseTransaction } from "../authorization/repository";
import { withDatabaseConnection } from "../client";

export type EventPhotoRecord = Readonly<{
  editable: boolean;
  photos: readonly {
    slot: EventPhotoSlot;
    revision: number;
    path: string | null;
  }[];
}>;

export class EventPhotoError extends Error {
  constructor(public readonly status: "forbidden" | "conflict" | "invalid") {
    super("Event photo operation failed.");
  }
}

function databaseError(error: unknown): never {
  let current = error;
  for (
    let depth = 0;
    depth < 8 && current && typeof current === "object";
    depth++
  ) {
    const { code, cause } = current as { code?: string; cause?: unknown };
    if (code === "42501") throw new EventPhotoError("forbidden");
    if (code === "22023") throw new EventPhotoError("invalid");
    if (code === "40001" || code === "23505")
      throw new EventPhotoError("conflict");
    current = cause;
  }
  throw error;
}

export async function eventPhotoRecord(
  target: EventPhotoTarget,
  tx?: ActorDatabaseTransaction,
  community = false,
) {
  const query = target.appointment
    ? sql`select app.appointment_photo_snapshot(
      ${target.gymId ?? null}::uuid, ${target.eventId}::uuid, ${target.appointment === "linked"}::boolean, ${!!tx && !community}::boolean
    ) as media`
    : sql`select app.event_photo_snapshot(
    ${target.gymId ?? null}::uuid, ${target.eventId}::uuid, ${!!tx && !community}::boolean, ${community}::boolean
  ) as media`;
  try {
    const [row] = tx
      ? await tx.execute<{ media: EventPhotoRecord | null }>(query)
      : await withDatabaseConnection(({ db }) =>
          db.execute<{ media: EventPhotoRecord | null }>(query),
        );
    if (!row?.media) return null;
    validateRecord(row.media, target, community);
    return row.media;
  } catch (error) {
    return databaseError(error);
  }
}

function validateRecord(media: EventPhotoRecord, target: EventPhotoTarget, community: boolean) {
  const { editable, photos } = media;
  if (
    typeof editable !== "boolean" ||
    !Array.isArray(photos) ||
    photos.length > 4 ||
    new Set(photos.map(({ slot }) => slot)).size !== photos.length ||
    photos.some(
      ({ slot, revision, path }) =>
        !isEventPhotoSlot(slot) ||
        (slot === 0 && !target.gymId && !community && !target.appointment) ||
        !isWebsiteRevision(revision) ||
        (path !== null &&
          (typeof path !== "string" ||
            !isOwnedProfileImageStoragePath(path, path.split("/")[0]))),
    )
  )
    throw new Error("Invalid event photo record.");
}

export async function publicCoachAppointmentCoverRecords(ids: readonly string[]) {
  if (ids.length === 0) return [];
  const rows = await withDatabaseConnection(({ db }) =>
    db.execute<{ id: string; media: EventPhotoRecord }>(
      sql`select id, media from unnest(array[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`,`)}]) as target(id)
        cross join lateral app.appointment_photo_snapshot(null, target.id, false, false) as photo(media)
        where media->'photos' @> '[{"slot":0}]'::jsonb`,
    ),
  );
  for (const { id, media } of rows) {
    validateRecord(media, { eventId: id, appointment: "owned" }, false);
  }
  return rows;
}

export async function setEventPhotoRecord(
  tx: ActorDatabaseTransaction,
  target: EventPhotoTarget,
  slot: EventPhotoSlot,
  revision: number,
  path: string | null,
) {
  try {
    const query = target.appointment
      ? sql`select app.set_owned_appointment_photo(
        ${target.gymId ?? null}::uuid, ${target.eventId}::uuid, ${target.appointment === "linked"}::boolean,
        ${slot}::smallint, ${revision}::integer, ${path}::text
      ) as previous`
      : sql`select app.set_owned_event_photo(
        ${target.gymId ?? null}::uuid, ${target.eventId}::uuid,
        ${slot}::smallint, ${revision}::integer, ${path}::text
      ) as previous`;
    const [row] = await tx.execute<{ previous: string | null }>(query);
    if (!row) throw new Error("Missing event photo result.");
    return row.previous;
  } catch (error) {
    return databaseError(error);
  }
}
