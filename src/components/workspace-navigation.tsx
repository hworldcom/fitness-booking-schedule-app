"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { COACH_WORKSPACE_DESTINATIONS } from "./coach-workspace-destinations";
import { selectedCoachWorkspaceDestination } from "@/domain/coach-workspace";
import { isNavigationHrefActive } from "@/domain/workspace-navigation";

type Props = {
  navigation: readonly Readonly<{
    label: string;
    href: string;
    Icon: LucideIcon;
  }>[];
  pathname: string;
  mobile?: boolean;
  activityCreate?: ReactNode;
};

export function WorkspaceNavigation(props: Props) {
  return (
    <Suspense
      fallback={<WorkspaceNavigationItems {...props} viewValues={null} />}
    >
      <QueryNavigation {...props} />
    </Suspense>
  );
}

function QueryNavigation(props: Props) {
  const params = useSearchParams();
  return (
    <WorkspaceNavigationItems
      {...props}
      viewValues={params?.getAll("view") ?? []}
    />
  );
}

export function WorkspaceNavigationItems({
  navigation,
  pathname,
  mobile = false,
  activityCreate,
  viewValues,
}: Props & { viewValues: readonly string[] | null }) {
  const selected =
    viewValues === null
      ? null
      : selectedCoachWorkspaceDestination(pathname, viewValues);
  return navigation.map(({ label, href, Icon }) => {
    const coachDestination = COACH_WORKSPACE_DESTINATIONS.find(
      (item) => item.href === href,
    );
    const active = coachDestination
      ? coachDestination.id === selected
      : isNavigationHrefActive(pathname, href);
    const link = (
      <Link
        href={href}
        key={href}
        className={
          mobile
            ? active
              ? "active"
              : ""
            : `nav-item ${active ? "active" : ""}`
        }
        aria-current={active ? "page" : undefined}
        aria-label={mobile ? label : undefined}
      >
        <Icon
          size={mobile ? 21 : 22}
          strokeWidth={1.7}
          aria-hidden="true"
          fill={href === "/" && active ? "currentColor" : "none"}
        />
        <span>{label}</span>
      </Link>
    );
    if (coachDestination?.id === "events" && activityCreate) {
      return (
        <div className="coach-activities-nav-row" key={href}>
          {link}
          {activityCreate}
        </div>
      );
    }
    return link;
  });
}
