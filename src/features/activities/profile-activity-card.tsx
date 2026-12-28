import Link from "next/link";
import type { ReactNode } from "react";
import type { CoachBannerImage } from "@/domain/coach-website";
import { EventCardCover } from "@/features/events/event-card-cover";
import "./discovery-cards.css";

export function ProfileActivityCard({
  href,
  title,
  cover,
  fallback,
  fallbackLabel,
  children,
}: {
  href: string;
  title: string;
  cover: CoachBannerImage | null;
  fallback: CoachBannerImage;
  fallbackLabel?: string;
  children: ReactNode;
}) {
  return (
    <li className="explore-card profile-activity-card">
      <div className="explore-card-media">
        <EventCardCover
          event={cover}
          coach={null}
          fallback={fallback}
          fallbackLabel={fallbackLabel}
        />
      </div>
      <div className="explore-card-body">
        <h3>
          <Link className="explore-card-title" href={href} prefetch={false}>
            {title}
          </Link>
        </h3>
        {children}
      </div>
    </li>
  );
}
