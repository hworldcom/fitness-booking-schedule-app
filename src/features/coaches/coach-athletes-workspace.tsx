"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { UserRoundCheck, UsersRound } from "lucide-react";
import {
  coachAthletesHref,
  type CoachAthletesSection,
} from "@/domain/coach-athletes-navigation";

export function CoachAthletesWorkspace({
  active,
  children,
  navigationDisabled = false,
  headingActions,
}: {
  active: CoachAthletesSection;
  children?: ReactNode;
  navigationDisabled?: boolean;
  headingActions?: ReactNode;
}) {
  return (
    <div className="coach-workspace coach-athletes-workspace">
      <header className="coach-workspace-header">
        <div>
          <span className="eyebrow">YOUR ATHLETES</span>
          <h1>My athletes</h1>
        </div>
        {headingActions && (
          <div className="coach-workspace-header-actions">{headingActions}</div>
        )}
      </header>
      <CoachAthletesNavigation
        active={active}
        navigationDisabled={navigationDisabled}
      />
      {children}
    </div>
  );
}

export function CoachAthletesNavigation({
  active,
  navigationDisabled = false,
}: {
  active: CoachAthletesSection;
  navigationDisabled?: boolean;
}) {
  return (
    <nav
      className="workspace-section-navigation"
      aria-label="My athletes sections"
    >
      {(
        [
          ["connected", "All athletes", UsersRound],
          ["members", "Community members", UserRoundCheck],
        ] as const
      ).map(([section, label, Icon]) => (
        <Link
          key={section}
          href={coachAthletesHref(section)}
          aria-current={
            (
              section === "connected"
                ? active !== "members"
                : active === section
            )
              ? "page"
              : undefined
          }
          aria-disabled={navigationDisabled || undefined}
          tabIndex={navigationDisabled ? -1 : undefined}
          onClick={(event) => {
            if (navigationDisabled) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        >
          <Icon size={16} aria-hidden="true" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
