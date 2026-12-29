import {
  BookOpenCheck,
  House,
  ListChecks,
  MapPin,
  Settings,
  UserRound,
  UsersRound,
} from "lucide-react";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import {
  isCoachWorkspacePath,
  isPersonalWorkspacePath,
  isProfilePath,
  PERSONAL_BOOKINGS_LABEL,
  PERSONAL_SETTINGS_PATH,
  resolveWorkspaceView,
  workspaceViewLabel,
  type WorkspaceView,
} from "@/auth/workspace-view";
import { HOW_IT_WORKS_PATH } from "@/domain/public-guides";
import {
  MY_BOOKINGS_PATH,
  MY_COMMUNITIES_PATH,
} from "@/domain/workspace-navigation";
import { explorePaths } from "@/explore/contracts";
import { COACH_WORKSPACE_DESTINATIONS } from "./coach-workspace-destinations";

const home = { label: "Home", href: "/", Icon: House };
const explore = {
  label: "Explore",
  href: explorePaths.activities,
  Icon: MapPin,
};
const guide = {
  label: "How it works",
  href: HOW_IT_WORKS_PATH,
  Icon: ListChecks,
};
const profile = { label: "Profile", href: "/profile", Icon: UserRound };

const personalNavigation = [
  {
    label: PERSONAL_BOOKINGS_LABEL,
    href: MY_BOOKINGS_PATH,
    Icon: BookOpenCheck,
  },
  { label: "Communities", href: MY_COMMUNITIES_PATH, Icon: UsersRound },
  { label: "Settings", href: PERSONAL_SETTINGS_PATH, Icon: Settings },
] as const;

const suspendedCoachNavigation = COACH_WORKSPACE_DESTINATIONS.filter(
  ({ id }) => id !== "marketing" && id !== "settings",
);

export function navigationForActor(
  actor: ActorSnapshot,
  path = "",
  view: WorkspaceView = "athlete",
) {
  if (actor.status !== "authorized") {
    const homeOnly =
      isCoachWorkspacePath(path) ||
      isProfilePath(path) ||
      (isPersonalWorkspacePath(path) && path !== PERSONAL_SETTINGS_PATH);
    return homeOnly ? [home] : [home, explore, guide];
  }

  if (resolveWorkspaceView(actor, path, view) === "athlete")
    return personalNavigation;
  return actor.coachAccessStatus === "suspended"
    ? suspendedCoachNavigation
    : COACH_WORKSPACE_DESTINATIONS;
}

export function mobileNavigationForActor(
  actor: ActorSnapshot,
  path = "",
  view: WorkspaceView = "athlete",
) {
  if (actor.status === "authorized")
    return navigationForActor(actor, path, view);
  return [isCoachWorkspacePath(path) ? home : explore, profile];
}

export function workspaceRoleLabel(
  actor: ActorSnapshot,
  view: WorkspaceView = "athlete",
) {
  if (actor.status !== "authorized") return "MovX preview";
  switch (actor.coachAccessStatus) {
    case "approved":
    case "demo":
      return workspaceViewLabel(view);
    case "suspended":
      return "Coach access limited";
    case "pending":
      return "Coach application pending";
    case "rejected":
      return "Coach application needs changes";
    case "not-applied":
      return workspaceViewLabel("athlete");
  }
}
