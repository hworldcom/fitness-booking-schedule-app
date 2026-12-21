"use client";

import Link from "next/link";
import {
  CalendarDays,
  ChevronDown,
  Plus,
  UserRound,
  UsersRound,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

const classChoice = {
  label: "Class",
  description: "Schedule an instructor-led class athletes can join.",
  href: "/coach/events/new?kind=class",
  Icon: UsersRound,
};
const eventChoice = {
  label: "Event",
  description: "Host a one-off workshop, meetup or group session.",
  href: "/coach/events/new?kind=event",
  Icon: CalendarDays,
};
const groupChoices = [classChoice, eventChoice];

const firstSessionChoices = [
  {
    label: "Private session",
    description: "Offer one-to-one training clients can request.",
    href: "/coach/session-types?create=private",
    Icon: UserRound,
  },
  { ...classChoice, label: "Group class" },
  eventChoice,
];

export function BookingSiteFirstSession({
  summaryClassName = "button dark",
}: {
  summaryClassName?: string;
}) {
  return (
    <SessionCreationMenu
      title="Create your first session"
      summaryClassName={summaryClassName}
      choices={firstSessionChoices}
    />
  );
}

export function CoachActivityCreateMenu({
  iconOnly = false,
}: {
  iconOnly?: boolean;
}) {
  return (
    <SessionCreationMenu
      title={iconOnly ? "Create a class or event" : "Create"}
      summaryClassName={
        iconOnly ? "coach-activities-nav-create" : "button dark"
      }
      choices={groupChoices}
      align={iconOnly ? "side" : "end"}
      trigger={
        <>
          <Plus size={19} aria-hidden="true" />
          {!iconOnly && "Create"}
        </>
      }
    />
  );
}

function SessionCreationMenu({
  title,
  summaryClassName,
  choices,
  align,
  trigger,
}: {
  title: string;
  summaryClassName: string;
  choices: typeof groupChoices;
  align?: "end" | "side";
  trigger?: ReactNode;
}) {
  const summaryRef = useRef<HTMLElement>(null);
  const choicesRef = useRef<HTMLUListElement>(null);
  const [sideOpen, setSideOpen] = useState(false);

  useLayoutEffect(() => {
    const summary = summaryRef.current;
    const menu = choicesRef.current;
    if (!sideOpen || !summary || !menu) return;

    const sidebar = summary.closest("aside") ?? summary;
    const positionMenu = () => {
      const { right } = sidebar.getBoundingClientRect();
      const { top } = summary.getBoundingClientRect();
      const maximumTop = window.innerHeight - menu.offsetHeight - 8;
      menu.style.position = "fixed";
      menu.style.left = `${right + 8}px`;
      menu.style.top = `${Math.max(8, Math.min(top, maximumTop))}px`;
    };

    positionMenu();
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", positionMenu, true);
    return () => {
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", positionMenu, true);
    };
  }, [sideOpen]);

  return (
    <details
      className="booking-site-first-session"
      data-align={align}
      onToggle={
        align === "side"
          ? (event) => setSideOpen(event.currentTarget.open)
          : undefined
      }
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
      <summary
        ref={summaryRef}
        className={summaryClassName}
        aria-label={trigger ? title : undefined}
      >
        {trigger ?? (
          <>
            {title} <ChevronDown size={17} aria-hidden="true" />
          </>
        )}
      </summary>
      <ul ref={choicesRef} className="booking-site-session-choices">
        {align === "side" && (
          <li className="coach-activities-menu-heading" role="presentation">
            Create
          </li>
        )}
        {choices.map(({ label, description, href, Icon }) => (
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
