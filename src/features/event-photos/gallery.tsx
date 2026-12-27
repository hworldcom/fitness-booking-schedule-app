"use client";

import Image from "next/image";
import { useState } from "react";
import type { CoachBannerImage } from "@/domain/coach-website";
import type { EventPhotos } from "@/domain/event-photos";
import { DEFAULT_COVER_SLOGAN } from "@/features/session-types/activity-cover";
import "@/features/session-types/activity-cover.css";

export function ActivityPhotoGallery({
  title,
  media,
  cover = null,
  alternateCover = null,
  fallback = null,
}: {
  title: string;
  media: EventPhotos | null;
  cover?: CoachBannerImage | null;
  alternateCover?: CoachBannerImage | null;
  fallback?: CoachBannerImage | null;
}) {
  const [selectedUrl, setSelectedUrl] = useState<string>();
  const [failedUrls, setFailedUrls] = useState<readonly string[]>([]);
  const primary =
    cover ??
    media?.photos.find(({ slot }) => slot === 0)?.image ??
    alternateCover ??
    fallback;
  const photos = [
    ...(primary ? [primary] : []),
    ...(media?.photos.flatMap(({ slot, image }) =>
      slot && image ? [image] : [],
    ) ?? []),
  ].filter(({ url }) => !failedUrls.includes(url));
  const alternate = [alternateCover, fallback].find(
    (image) => image && !failedUrls.includes(image.url),
  );
  const active =
    photos.find(({ url }) => url === selectedUrl) ?? photos[0] ?? alternate;

  function reject(url: string) {
    setFailedUrls((old) => (old.includes(url) ? old : [...old, url]));
  }

  return (
    <div
      role={active ? "group" : undefined}
      aria-label={active ? "Activity photos" : undefined}
    >
      <div className="activity-photo-frame">
        {active ? (
          <>
            <Image
              key={active.url}
              src={active.url}
              width={active.width}
              height={active.height}
              unoptimized
              loading="eager"
              alt={active.url === fallback?.url ? "" : `Photo of ${title}`}
              ref={(node) => {
                if (node?.complete && !node.naturalWidth) reject(active.url);
              }}
              onError={() => reject(active.url)}
            />
            {active.url === fallback?.url && (
              <span className="activity-cover-slogan">
                {DEFAULT_COVER_SLOGAN}
              </span>
            )}
          </>
        ) : failedUrls.length > 0 ? (
          <p role="status">Photo unavailable</p>
        ) : null}
      </div>
      {photos.length > 1 && (
        <div
          className="activity-photo-picker"
          role="group"
          aria-label="Choose a photo"
        >
          {photos.map((photo, index) => (
            <button
              key={photo.url}
              type="button"
              aria-label={`Photo ${index + 1} of ${photos.length}`}
              aria-pressed={photo.url === active?.url}
              onClick={() => setSelectedUrl(photo.url)}
            >
              <Image
                src={photo.url}
                width={photo.width}
                height={photo.height}
                unoptimized
                alt=""
                ref={(node) => {
                  if (node?.complete && !node.naturalWidth) reject(photo.url);
                }}
                onError={() => reject(photo.url)}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
