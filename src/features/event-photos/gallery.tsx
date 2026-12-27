import Image from "next/image";
import type { EventPhotos } from "@/domain/event-photos";
import "./event-photos.css";

export function EventPhotoGallery({ media }: { media: EventPhotos | null }) {
  const photos =
    media?.photos.filter(({ slot, image }) => slot !== 0 && image) ?? [];
  if (!photos.length) return null;
  return (
    <ul className="event-photo-gallery" aria-label="Event photos">
      {photos.map(
        ({ slot, image }) =>
          image && (
            <li key={slot}>
              <Image
                src={image.url}
                width={image.width}
                height={image.height}
                unoptimized
                alt={`Event photo ${slot}`}
              />
            </li>
          ),
      )}
    </ul>
  );
}
