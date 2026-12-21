"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import {
  CUSTOMER_SECTIONS,
  coachAthletesHref,
  type CoachAthletesSection,
} from "@/domain/coach-athletes-navigation";

export function CoachAthletesWorkspace({
  active,
  children,
  navigationDisabled = false,
  headingActions,
  search,
  showCommunity = true,
}: {
  active: CoachAthletesSection;
  children?: ReactNode;
  navigationDisabled?: boolean;
  headingActions?: ReactNode;
  search?: string;
  showCommunity?: boolean;
}) {
  const showCommunityLink = showCommunity && active !== "members";
  return (
    <div className="coach-workspace coach-athletes-workspace">
      <header className="coach-workspace-header">
        <h1>Customers</h1>
        {(headingActions || showCommunityLink) && (
          <div className="coach-workspace-header-actions">
            {showCommunityLink && (
              <Link
                href={coachAthletesHref("members")}
                className="button secondary coach-customer-community-link"
                aria-disabled={navigationDisabled || undefined}
                tabIndex={navigationDisabled ? -1 : undefined}
                onClick={(event) => {
                  if (navigationDisabled) event.preventDefault();
                }}
              >
                Community members
              </Link>
            )}
            {headingActions}
          </div>
        )}
      </header>
      <CoachAthletesNavigation
        active={active}
        navigationDisabled={navigationDisabled}
        search={search}
      />
      {children}
    </div>
  );
}

export function CoachAthletesNavigation({
  active,
  navigationDisabled = false,
  search,
}: {
  active: CoachAthletesSection;
  navigationDisabled?: boolean;
  search?: string;
}) {
  return (
    <nav
      className="workspace-section-navigation"
      aria-label="Customer sections"
    >
      {CUSTOMER_SECTIONS.map(({ section, label }) => (
        <Link
          key={section}
          href={coachAthletesHref(section, search)}
          aria-current={active === section ? "page" : undefined}
          aria-disabled={navigationDisabled || undefined}
          tabIndex={navigationDisabled ? -1 : undefined}
          onClick={(event) => {
            if (navigationDisabled) event.preventDefault();
          }}
        >
          {label}
          {section === "membership" && (
            <span className="workspace-section-count">Coming soon</span>
          )}
        </Link>
      ))}
    </nav>
  );
}
