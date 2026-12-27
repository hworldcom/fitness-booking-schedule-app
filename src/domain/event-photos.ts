import type {
  CoachBannerImage,
  CoachWebsiteFailure,
} from "@/domain/coach-website";

export const EVENT_PHOTO_SIZE = {
  width: 1200,
  height: 800,
  maxBytes: 1024 * 1024,
} as const;
export const EVENT_GALLERY_SLOTS = [1, 2, 3] as const;
export type EventPhotoSlot = 0 | (typeof EVENT_GALLERY_SLOTS)[number];
export type EventPhotoTarget = Readonly<{
  eventId: string;
  gymId?: string;
  appointment?: "owned" | "linked";
}>;
export type EventPhotos = Readonly<{
  editable: boolean;
  photos: readonly Readonly<{
    slot: EventPhotoSlot;
    revision: number;
    image: CoachBannerImage | null;
  }>[];
}>;
export type EventPhotosResult =
  | { status: "ready"; media: EventPhotos }
  | { status: "saved"; media: EventPhotos; cleanupPending: boolean }
  | CoachWebsiteFailure;

export function isEventPhotoSlot(value: number): value is EventPhotoSlot {
  return Number.isInteger(value) && value >= 0 && value <= 3;
}

export function eventPhotosUrl(target: EventPhotoTarget, query?: Record<string, string>) {
  const params = new URLSearchParams(query);
  if (target.appointment) params.set("appointment", target.appointment);
  const suffix = params.size ? `?${params}` : "";
  return `/api/event-photos/${target.gymId ?? "coach"}/${target.eventId}${suffix}`;
}
