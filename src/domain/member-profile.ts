import { isCanonicalUuid } from "./coach-bookings";

export type MemberProfile = Readonly<{
  id: string;
  displayName: string;
  imageUrl: string | null;
}>;

export type OwnedMemberProfileLink = Readonly<{
  profileId: string;
  slug: string | null;
  enabled: boolean;
  revision: number;
}>;

export function isMemberProfileSlug(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9_-]{2,47}$/.test(value);
}

export function memberPublicSlug(segment: string): string | null {
  const value = segment.replace(/^%40/i, "@");
  if (!value.startsWith("@")) return null;
  const slug = value.slice(1).toLowerCase();
  return isMemberProfileSlug(slug) ? slug : null;
}

export function memberPublicHref(slug: string): string {
  if (!isMemberProfileSlug(slug)) throw Error("Invalid personal profile URL.");
  return `/members/@${slug}`;
}

export function memberProfileHref(id: string) {
  if (!isCanonicalUuid(id)) throw Error("Invalid member profile.");
  return `/members/${id}`;
}

export function memberAvatarUrl(id: string, updatedAt: string | null) {
  if (!updatedAt) return null;
  if (!isCanonicalUuid(id) || !Number.isFinite(Date.parse(updatedAt)))
    throw Error("Invalid member photo.");
  return `/api/members/${id}/avatar?v=${encodeURIComponent(new Date(updatedAt).toISOString())}`;
}

export function isMemberAvatarUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^\/api\/members\/([^/]+)\/avatar\?v=([^&]+)$/.exec(value);
  if (!match || !isCanonicalUuid(match[1])) return false;
  try {
    return Number.isFinite(Date.parse(decodeURIComponent(match[2])));
  } catch {
    return false;
  }
}
