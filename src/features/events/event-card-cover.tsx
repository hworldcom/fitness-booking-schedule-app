"use client";
/* eslint-disable @next/next/no-img-element -- normalized public card variants already have bounded dimensions */
import { useState } from "react";
import type { CoachBannerImage } from "@/domain/coach-website";
import {
  DEFAULT_COVER_SLOGAN,
  DEFAULT_EVENT_COVER,
} from "@/features/session-types/activity-cover";
import "@/features/session-types/activity-cover.css";
import "@/features/event-photos/event-photos.css";

export function visibleEventCover(
  event: CoachBannerImage | null,
  coach: CoachBannerImage | null,
  failed: readonly string[],
  fallback: CoachBannerImage | null = null,
) {
  return (
    [event, coach, fallback].find((image) => image && !failed.includes(image.url)) ?? null
  );
}
export function EventCardCover({
  event,
  coach,
  useEventDefault = false,
  fallback = useEventDefault ? DEFAULT_EVENT_COVER : null,
  fallbackLabel = DEFAULT_COVER_SLOGAN,
}: {
  event: CoachBannerImage | null;
  coach: CoachBannerImage | null;
  useEventDefault?: boolean;
  fallback?: CoachBannerImage | null;
  fallbackLabel?: string;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const image = visibleEventCover(event, coach, failed, fallback);
  const reject = () =>
    image &&
    setFailed((old) => (old.includes(image.url) ? old : [...old, image.url]));
  return (
    <span
      className={`event-card-cover${image ? " has-banner" : ""}${fallback ? " event-photos-default-cover" : ""}`}
      aria-hidden="true"
    >
      {image && (
        <img
          src={image.url}
          width={image.width}
          height={image.height}
          loading="lazy"
          alt=""
          ref={(node) => {
            if (node?.complete && node.naturalWidth === 0) reject();
          }}
          onError={reject}
        />
      )}
      {image && image === fallback && (
        <span className="activity-cover-slogan">{fallbackLabel}</span>
      )}
    </span>
  );
}
