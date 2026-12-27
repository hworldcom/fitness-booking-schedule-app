import { publicCoachHandle } from "./coach-public-url";

export const BOOKING_SITE_IMPORT_HREF = "/profile/coach?setup=import";
export const BOOKING_SITE_SETUP_TITLE =
  "Create a booking site for your community";

function usernameCandidate(value: string) {
  const candidate = value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const prefixed = /^\d/.test(candidate) ? `coach_${candidate}` : candidate;
  const truncated = prefixed.slice(0, 30).replace(/_+$/, "");
  return publicCoachHandle(`@${truncated}`) ?? "";
}

export function suggestedBookingSiteUsernameFromName(name: string) {
  return usernameCandidate(name);
}

export function suggestedBookingSiteUsername({
  website,
  instagram,
}: {
  website?: URL;
  instagram?: string;
}) {
  const siteLabel = website?.hostname.replace(/^www\./, "").split(".")[0] ?? "";
  return usernameCandidate(siteLabel) || usernameCandidate(instagram ?? "");
}

export type BookingSiteImportSource = "website" | "instagram";

export type BookingSiteImportDetails = Readonly<{
  displayName: string | null;
  bio: string | null;
  address: string | null;
  pictureUrl: string | null;
  picturePreviewUrl?: string;
  coverCandidates?: readonly string[];
  coverPreviewUrl?: string;
}>;

export type BookingSiteImportResult =
  | Readonly<{
      status: "ready";
      details: BookingSiteImportDetails;
      suggestedUsername?: string;
    }>
  | Readonly<{
      status:
        | "invalid-source"
        | "no-details"
        | "instagram-unavailable"
        | "signed-out"
        | "forbidden"
        | "unavailable";
    }>;
