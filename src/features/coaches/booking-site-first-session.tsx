"use client";

import Link from "next/link";
import { CalendarDays, ChevronDown, UserRound, UsersRound } from "lucide-react";
import "./booking-site-first-session.css";

const sessionChoices = [
  {
    label: "Private session",
    description: "Offer one-to-one training clients can request.",
    href: "/coach/session-types?create=private",
    Icon: UserRound,
  },
  {
    label: "Group class",
    description: "Schedule an instructor-led class athletes can join.",
    href: "/coach/events/new?kind=class",
    Icon: UsersRound,
  },
  {
    label: "Event",
    description: "Create a one-off workshop, meetup or group activity.",
    href: "/coach/events/new?kind=event",
    Icon: CalendarDays,
  },
];

export function BookingSiteFirstSession({
  summaryClassName = "button dark",
}: {
  summaryClassName?: string;
}) {
  return (
    <details
      className="booking-site-first-session"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary className={summaryClassName}>
        Create your first session <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <ul className="booking-site-session-choices">
        {sessionChoices.map(({ label, description, href, Icon }) => (
          <li key={href}>
            <Link href={href} prefetch={false}>
              <span className="booking-site-session-icon">
                <Icon size={20} aria-hidden="true" />
              </span>
              <span>
                <strong>{label}</strong>
                <small>{description}</small>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
