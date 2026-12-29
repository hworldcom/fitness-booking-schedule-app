import "server-only";
import { sql } from "drizzle-orm";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import {
  isMemberProfileSlug,
  type OwnedMemberProfileLink,
} from "@/domain/member-profile";
import { isOwnedProfileImageStoragePath } from "@/profile-images/contracts";
import { withDatabaseConnection } from "@/server/db/client";
import type { ActorDatabaseTransaction } from "../authorization/repository";

export async function memberProfileRecord(
  tx: ActorDatabaseTransaction,
  id: string,
) {
  const rows = await tx.execute<{
    profile_id: string;
    display_name: string;
    avatar_storage_path: string | null;
    avatar_updated_at: string | Date | null;
  }>(sql`select * from app.current_member_profile(${id}::uuid)`);
  if (!rows.length) return null;
  const row = rows[0];
  if (
    rows.length !== 1 ||
    row.profile_id !== id ||
    typeof row.display_name !== "string" ||
    !row.display_name.trim() ||
    (row.avatar_storage_path !== null &&
      !isOwnedProfileImageStoragePath(row.avatar_storage_path, id))
  )
    throw Error("Invalid member profile response.");
  return {
    id: row.profile_id,
    displayName: row.display_name,
    path: row.avatar_storage_path,
    updatedAt: row.avatar_updated_at
      ? new Date(row.avatar_updated_at).toISOString()
      : null,
  };
}

function parseOwnedMemberProfileLink(
  value: unknown,
): OwnedMemberProfileLink | null {
  if (!value || typeof value !== "object") return null;
  const link = value as OwnedMemberProfileLink;
  if (
    !isCanonicalUuid(link.profileId) ||
    (link.slug !== null && !isMemberProfileSlug(link.slug)) ||
    typeof link.enabled !== "boolean" ||
    (link.enabled && link.slug === null) ||
    !Number.isSafeInteger(link.revision) ||
    link.revision < 0
  )
    return null;
  return link;
}

export async function ownedMemberProfileLinkRecord(
  tx: ActorDatabaseTransaction,
) {
  const [row] = await tx.execute<{ value: unknown }>(
    sql`select app.owned_member_profile_link() as value`,
  );
  return parseOwnedMemberProfileLink(row?.value);
}

export async function setOwnedMemberProfileLinkRecord(
  tx: ActorDatabaseTransaction,
  profileId: string,
  revision: number,
  enabled: boolean,
) {
  const [row] = await tx.execute<{ value: unknown }>(
    sql`select app.set_owned_member_profile_link(${profileId}::uuid, ${revision}::integer, ${enabled}::boolean) as value`,
  );
  const value = row?.value;
  if (
    value &&
    typeof value === "object" &&
    "conflict" in value &&
    value.conflict === true
  )
    return { status: "conflict" as const };
  const link = parseOwnedMemberProfileLink(value);
  return link
    ? { status: "saved" as const, link }
    : { status: "unavailable" as const };
}

export async function publicMemberProfileLinkRecord(slug: string) {
  return withDatabaseConnection(async ({ db }) => {
    const [row] = await db.execute<{
      profile_id: string;
      display_name: string;
      avatar_storage_path: string | null;
      avatar_updated_at: string | Date | null;
      revision: number;
    }>(sql`select * from app.public_member_profile_link(${slug})`);
    if (!row) return null;
    if (
      !isCanonicalUuid(row.profile_id) ||
      typeof row.display_name !== "string" ||
      !row.display_name.trim() ||
      !Number.isSafeInteger(row.revision) ||
      row.revision < 1 ||
      (row.avatar_storage_path !== null &&
        !isOwnedProfileImageStoragePath(
          row.avatar_storage_path,
          row.profile_id,
        ))
    )
      throw Error("Invalid public personal profile response.");
    return {
      displayName: row.display_name,
      path: row.avatar_storage_path,
      updatedAt: row.avatar_updated_at
        ? new Date(row.avatar_updated_at).toISOString()
        : null,
      revision: row.revision,
    };
  });
}
