import "server-only";
import { memberPublicHref } from "@/domain/member-profile";
import { withAuthorizedActor } from "@/server/authorization/service";
import {
  ownedMemberProfileLinkRecord,
  publicMemberProfileLinkRecord,
  setOwnedMemberProfileLinkRecord,
} from "@/server/db/member-profiles/repository";
import { readCurrentSharedPicture } from "@/server/profile-images/shared-picture-workflow";
import { profileImageStorage } from "@/server/storage/profile-images";

export async function ownedMemberProfileLink() {
  const result = await withAuthorizedActor(ownedMemberProfileLinkRecord);
  return result.status === "authorized" ? result.value : null;
}

export async function setOwnedMemberProfileLink(
  profileId: string,
  revision: number,
  enabled: boolean,
) {
  const result = await withAuthorizedActor((tx) =>
    setOwnedMemberProfileLinkRecord(tx, profileId, revision, enabled),
  );
  return result.status === "authorized"
    ? result.value
    : { status: "unavailable" as const };
}

export async function publicMemberProfile(slug: string) {
  try {
    const record = await publicMemberProfileLinkRecord(slug);
    if (!record) return { status: "not-found" as const };
    return {
      status: "ready" as const,
      displayName: record.displayName,
      imageUrl:
        record.path && record.updatedAt
          ? `/api${memberPublicHref(slug)}/public-avatar?v=${encodeURIComponent(record.updatedAt)}`
          : null,
    };
  } catch {
    return { status: "unavailable" as const };
  }
}

export function publicMemberAvatar(slug: string, version: string | null) {
  return readCurrentSharedPicture(
    async () => {
      const current = await publicMemberProfileLinkRecord(slug);
      return current?.path && current.updatedAt && current.updatedAt === version
        ? {
            path: current.path,
            version: String(current.revision),
            avatarVersion: current.updatedAt,
          }
        : null;
    },
    (path) => profileImageStorage.download({ scope: "account-avatar", path }),
  );
}
