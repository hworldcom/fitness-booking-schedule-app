"use client";

import Link from "next/link";
import {
  ChevronDown,
  Globe,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import type { GroupAudience } from "@/domain/group-sessions";
import type { ReactNode } from "react";
import "./session-creation-layout.css";

export type SessionCreationView = "edit" | "preview";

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
  groupLabel = "Group",
  locked = false,
  hasChanges = false,
  showFormats = true,
  audience = "everyone",
  onAudienceChange,
}: {
  format: "group" | "private";
  groupLabel?: string;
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
              ["group", groupLabel, "/coach/events/new?kind=class", UsersRound],
              [
                "private",
                "Private",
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
  booking,
  children,
}: {
  id?: string;
  kind: string;
  title: string;
  description: string;
  venue?: string;
  timing?: string;
  booking?: string;
  children?: ReactNode;
}) {
  return (
    <aside
      id={id}
      className="session-creation-preview"
      aria-label="Booking page preview"
    >
      <h2>Booking page preview</h2>
      <div className="session-creation-preview-card">
        <div className="session-creation-preview-cover">
          <span>{kind}</span>
          <h3>{title.trim() || `Untitled ${kind.toLowerCase()}`}</h3>
        </div>
        <div className="session-creation-preview-details">
          {venue && <p className="session-creation-preview-venue">{venue}</p>}
          {timing && <p>{timing}</p>}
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
