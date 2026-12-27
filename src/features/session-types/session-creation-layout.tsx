"use client";

import Link from "next/link";
import Image from "next/image";
import {
  CalendarDays,
  ChevronDown,
  Globe,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import type { GroupAudience } from "@/domain/group-sessions";
import type { CoachBannerImage } from "@/domain/coach-website";
import { useState, type ReactNode } from "react";
import { DEFAULT_COVER_SLOGAN } from "./activity-cover";
import "./activity-cover.css";
import "./session-creation-layout.css";

export type SessionCreationView = "edit" | "preview";

export const ACTIVITY_PREVIEW_COVER: CoachBannerImage = {
  url: "/images/default-activity-preview.webp",
  width: 1200,
  height: 800,
};

export function ActivityPriceChoice({
  paid,
  onChange,
}: {
  paid: boolean;
  onChange: (paid: boolean) => void;
}) {
  return (
    <div
      className="activity-price-options"
      role="group"
      aria-label="Price type"
    >
      <button
        type="button"
        className="button secondary"
        aria-pressed={!paid}
        onClick={() => onChange(false)}
      >
        Free
      </button>
      <button
        type="button"
        className="button secondary"
        aria-pressed={paid}
        onClick={() => onChange(true)}
      >
        Paid
      </button>
    </div>
  );
}

export function SessionCreationViewSwitch({
  view,
  editorId,
  previewId,
  onChange,
  previewDisabled,
}: {
  view: SessionCreationView;
  editorId: string;
  previewId: string;
  onChange: (view: SessionCreationView) => void;
  previewDisabled: boolean;
}) {
  return (
    <div
      className="session-creation-view-switch"
      role="group"
      aria-label="Editor and preview"
    >
      <button
        type="button"
        aria-pressed={view === "edit"}
        aria-controls={editorId}
        onClick={() => onChange("edit")}
      >
        Edit session
      </button>
      <button
        type="button"
        aria-pressed={view === "preview"}
        aria-controls={previewId}
        disabled={previewDisabled}
        onClick={() => onChange("preview")}
      >
        Booking preview
      </button>
    </div>
  );
}

export function SessionCreationDisclosure({
  title,
  summary,
  icon: Icon,
  open,
  compact = false,
  children,
}: {
  title: string;
  summary: string;
  icon: LucideIcon;
  open?: boolean;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      className="session-creation-disclosure"
      data-compact={compact || undefined}
      open={open}
      onInvalidCapture={(event) => {
        event.currentTarget.open = true;
      }}
    >
      <summary>
        <Icon size={20} aria-hidden="true" />
        <span>
          <strong>{title}</strong>
          <small>{summary}</small>
        </span>
        <ChevronDown
          className="session-creation-disclosure-chevron"
          size={17}
          aria-hidden="true"
        />
      </summary>
      <div className="session-creation-disclosure-fields">{children}</div>
    </details>
  );
}

export function SessionCreationControls({
  format,
  locked = false,
  hasChanges = false,
  showFormats = true,
  audience = "everyone",
  onAudienceChange,
}: {
  format: "class" | "event" | "private";
  locked?: boolean;
  hasChanges?: boolean;
  showFormats?: boolean;
  audience?: GroupAudience;
  onAudienceChange?: (audience: GroupAudience) => void;
}) {
  const audienceOptions = [
    {
      value: "everyone",
      label: "Everyone",
      Icon: Globe,
      description:
        "Anyone who can access your listing can view the session and request a booking.",
    },
    {
      value: "community",
      label: "Community",
      Icon: UsersRound,
      description:
        "Members of your community can view this session and request a booking.",
    },
  ] as const;
  const selected =
    audienceOptions.find(({ value }) => value === audience) ??
    audienceOptions[0];
  return (
    <div className="session-creation-controls">
      {showFormats && (
        <nav className="session-creation-formats" aria-label="Session format">
          {(
            [
              ["class", "Class", "/coach/events/new?kind=class", UsersRound],
              ["event", "Event", "/coach/events/new?kind=event", CalendarDays],
              [
                "private",
                "Appointment",
                "/coach/session-types?create=private",
                UserRound,
              ],
            ] as const
          ).map(([choice, label, href, Icon]) => {
            const content = (
              <>
                <Icon size={16} aria-hidden="true" />
                {label}
              </>
            );
            return choice === format || locked ? (
              <span
                key={choice}
                aria-current={choice === format ? "page" : undefined}
              >
                {content}
              </span>
            ) : (
              <Link
                key={choice}
                href={href}
                prefetch={false}
                onClick={(event) => {
                  if (
                    hasChanges &&
                    !window.confirm("Leave this unsaved session?")
                  ) {
                    event.preventDefault();
                  }
                }}
              >
                {content}
              </Link>
            );
          })}
        </nav>
      )}
      <details
        className="session-creation-audience"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            event.currentTarget.open = false;
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !event.currentTarget.open) return;
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }}
      >
        <summary aria-label={`Visibility, ${selected.label}`}>
          <selected.Icon size={16} aria-hidden="true" /> {selected.label}
        </summary>
        <ul className="session-creation-audience-options">
          {audienceOptions.map(({ value, label, Icon, description }) => {
            const content = (
              <>
                <Icon size={17} aria-hidden="true" />
                <span>
                  <strong>{label}</strong>
                  <small>
                    {format === "private" && value === "community"
                      ? "Community access is available for group classes and events."
                      : description}
                  </small>
                </span>
              </>
            );
            return (
              <li
                key={value}
                aria-current={value === audience ? true : undefined}
              >
                {onAudienceChange ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      const menu = event.currentTarget.closest("details");
                      onAudienceChange(value);
                      if (menu) {
                        menu.open = false;
                        menu.querySelector("summary")?.focus();
                      }
                    }}
                  >
                    {content}
                  </button>
                ) : (
                  <div
                    className={
                      value === audience
                        ? ""
                        : "session-creation-audience-unavailable"
                    }
                  >
                    {content}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </div>
  );
}

export function SessionCreationPreview({
  id,
  kind,
  title,
  description,
  venue,
  timing,
  price,
  capacity,
  booking,
  cover,
  fallbackCover,
  coverAction,
  photoControls,
  children,
}: {
  id?: string;
  kind: string;
  title: string;
  description: string;
  venue?: string;
  timing?: string;
  price?: string;
  capacity?: string;
  booking?: string;
  cover?: CoachBannerImage;
  fallbackCover?: CoachBannerImage;
  coverAction?: ReactNode;
  photoControls?: ReactNode;
  children?: ReactNode;
}) {
  const [failedCoverUrl, setFailedCoverUrl] = useState<string>();
  const image = cover && cover.url !== failedCoverUrl ? cover : fallbackCover;
  return (
    <aside
      id={id}
      className="session-creation-preview"
      aria-label="Booking page preview"
    >
      <h2>Booking page preview</h2>
      <div className="session-creation-preview-card">
        <div
          className="session-creation-preview-cover"
          data-photo={image ? true : undefined}
        >
          {image && (
            <div className="session-creation-preview-photo">
              <Image
                key={image.url}
                src={image.url}
                width={image.width}
                height={image.height}
                unoptimized
                alt=""
                onError={
                  image === cover
                    ? () => setFailedCoverUrl(image.url)
                    : undefined
                }
              />
              {image === fallbackCover && (
                <span className="activity-cover-slogan">
                  {DEFAULT_COVER_SLOGAN}
                </span>
              )}
              {coverAction}
            </div>
          )}
          {photoControls}
          <span>{kind}</span>
          <h3>{title.trim() || `Untitled ${kind.toLowerCase()}`}</h3>
        </div>
        <div className="session-creation-preview-details">
          {venue && <p className="session-creation-preview-venue">{venue}</p>}
          {timing && <p>{timing}</p>}
          {price && <p>{price}</p>}
          {capacity && <p>{capacity}</p>}
          {booking && <p>{booking}</p>}
          {description.trim() && (
            <p className="session-creation-preview-description">
              {description}
            </p>
          )}
        </div>
      </div>
      {children}
    </aside>
  );
}
