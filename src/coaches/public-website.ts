import { coachProfileHref } from "@/domain/coach-public-url";
import type { CoachProjection } from "@/domain/coaches";
import type { CoachBannerImage, CoachWebsite } from "@/domain/coach-website";
import type { GroupSession } from "@/domain/group-sessions";
import type { CoachGymClass } from "@/domain/gym-workspace";

/** The origin must come from the existing validated site configuration, never a request Host. */
export function publicWebsiteIdentity(
  coach: CoachProjection,
  website: CoachWebsite | undefined,
  origin: string | null,
) {
  const path = coachProfileHref(coach);
  const title = website?.content.brandLabel
    ? `${coach.displayName} · ${website.content.brandLabel}`
    : `${coach.displayName} · Coach`;
  const description = coach.bio.trim().slice(0, 220);
  const url = origin ? new URL(path, origin).href : null;
  const image = website?.banner?.hero.url || coach.portraitUrl;
  return {
    path,
    title,
    description,
    url,
    image: origin && image ? new URL(image, origin).href : null,
  };
}

export type CoachPublicGroupDate = Pick<
  GroupSession,
  | "id"
  | "slug"
  | "audience"
  | "title"
  | "discipline"
  | "intendedLevel"
  | "startsAt"
  | "endsAt"
  | "priceCents"
  | "priceMode"
  | "currency"
> & {
  venue: Pick<GroupSession["venue"], "name" | "label">;
  cover?: CoachBannerImage | null;
};

export type CoachPublicGroups =
  | { status: "ready"; sessions: readonly CoachPublicGroupDate[] }
  | { status: "unavailable" };

export type CoachPublicGyms =
  | {
      status: "ready";
      gyms: readonly {
        id: string;
        name: string;
        classes: readonly CoachGymClass[];
        cover: CoachBannerImage | null;
      }[];
    }
  | { status: "unavailable" };
