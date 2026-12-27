import type { CoachAccessStatus } from "@/domain/coaches";
import { isPublicCoachPortraitUrl } from "@/profile-images/contracts";

export type ActorRole = "member" | "operator";
export const ACTOR_COACH_DISPLAY_NAME_HEADER = "x-movx-coach-display-name";

export type ActorSnapshot =
  | Readonly<{ status: "preview" }>
  | Readonly<{
      status: "authorized";
      profile: Readonly<{
        slug: string;
        displayName: string;
        avatarUrl: string | null;
        coachPortraitUrl: string | null;
        coachDisplayName?: string;
      }>;
      demoRun: Readonly<{ slug: string; name: string }>;
      role: ActorRole;
      coachAccessStatus: CoachAccessStatus;
    }>
  | Readonly<{ status: "signed-out" | "forbidden" | "unavailable" }>;

export const PREVIEW_ACTOR = Object.freeze({
  status: "preview",
} as const) satisfies ActorSnapshot;

export const SIGNED_OUT_ACTOR = Object.freeze({
  status: "signed-out",
} as const) satisfies ActorSnapshot;

export const FORBIDDEN_ACTOR = Object.freeze({
  status: "forbidden",
} as const) satisfies ActorSnapshot;

export const UNAVAILABLE_ACTOR = Object.freeze({
  status: "unavailable",
} as const) satisfies ActorSnapshot;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]) {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => key in value);
}

function isSlug(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 80 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}

function isName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 120;
}

export function isActorRole(value: unknown): value is ActorRole {
  return value === "member" || value === "operator";
}

function isCoachAccessStatus(value: unknown): value is CoachAccessStatus {
  return (
    value === "not-applied" ||
    value === "pending" ||
    value === "approved" ||
    value === "rejected" ||
    value === "suspended" ||
    value === "demo"
  );
}

export function isActorSnapshot(value: unknown): value is ActorSnapshot {
  if (!isRecord(value) || typeof value.status !== "string") return false;
  if (
    value.status === "preview" ||
    value.status === "signed-out" ||
    value.status === "forbidden" ||
    value.status === "unavailable"
  ) {
    return hasExactKeys(value, ["status"]);
  }
  if (value.status !== "authorized") return false;
  if (
    !hasExactKeys(value, [
      "status",
      "profile",
      "demoRun",
      "role",
      "coachAccessStatus",
    ])
  ) {
    return false;
  }
  if (!isRecord(value.profile)) return false;
  const profileKeys = ["slug", "displayName", "avatarUrl", "coachPortraitUrl"];
  if ("coachDisplayName" in value.profile) {
    if (
      !isName(value.profile.coachDisplayName) ||
      (value.coachAccessStatus !== "approved" &&
        value.coachAccessStatus !== "demo")
    )
      return false;
    profileKeys.push("coachDisplayName");
  }
  return (
    hasExactKeys(value.profile, profileKeys) &&
    isSlug(value.profile.slug) &&
    isName(value.profile.displayName) &&
    (value.profile.avatarUrl === null ||
      (typeof value.profile.avatarUrl === "string" &&
        /^\/api\/profile\/avatar[?]v=.{1,256}$/.test(
          value.profile.avatarUrl,
        ))) &&
    (value.profile.coachPortraitUrl === null ||
      isPublicCoachPortraitUrl(value.profile.coachPortraitUrl)) &&
    isRecord(value.demoRun) &&
    hasExactKeys(value.demoRun, ["slug", "name"]) &&
    isSlug(value.demoRun.slug) &&
    isName(value.demoRun.name) &&
    isActorRole(value.role) &&
    isCoachAccessStatus(value.coachAccessStatus)
  );
}
