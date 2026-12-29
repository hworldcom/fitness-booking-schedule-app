import {
  isNavigationHrefActive,
  MY_BOOKINGS_PATH,
  MY_COMMUNITIES_PATH,
} from "@/domain/workspace-navigation";
import type { ActorSnapshot } from "./actor-contracts";

export type WorkspaceView = "athlete" | "coach";

export const BUSINESS_WORKSPACE_LABEL = "Business workspace";
export const PERSONAL_BOOKINGS_LABEL = "My bookings";
export const PERSONAL_SETTINGS_PATH = "/settings";

export function hasCoachWorkspace(actor: ActorSnapshot) {
  return (
    actor.status === "authorized" &&
    (actor.coachAccessStatus === "approved" ||
      actor.coachAccessStatus === "demo" ||
      actor.coachAccessStatus === "suspended")
  );
}

export function isProfilePath(path: string) {
  return isNavigationHrefActive(path, "/profile");
}

export function isCoachWorkspacePath(path: string) {
  return (
    isNavigationHrefActive(path, "/coach") ||
    isNavigationHrefActive(path, "/profile/coach")
  );
}

export function isPersonalWorkspacePath(path: string) {
  return (
    path === PERSONAL_SETTINGS_PATH ||
    isNavigationHrefActive(path, MY_BOOKINGS_PATH) ||
    isNavigationHrefActive(path, MY_COMMUNITIES_PATH)
  );
}

export function workspaceViewForPath(path: string): WorkspaceView | null {
  if (isCoachWorkspacePath(path) || path === "/studio") return "coach";
  if (isPersonalWorkspacePath(path) || isProfilePath(path)) return "athlete";
  return null;
}

export function resolveWorkspaceView(
  actor: ActorSnapshot,
  path: string,
  preference: unknown = null,
): WorkspaceView {
  if (!hasCoachWorkspace(actor)) return "athlete";
  return (
    workspaceViewForPath(path) ?? (preference === "coach" ? "coach" : "athlete")
  );
}

export function workspaceViewStorageKey(actor: ActorSnapshot) {
  return actor.status === "authorized" && hasCoachWorkspace(actor)
    ? `movx-workspace-view:${actor.demoRun.slug}:${actor.profile.slug}`
    : null;
}

export function workspaceHref(view: WorkspaceView) {
  return view === "coach" ? "/coach" : MY_BOOKINGS_PATH;
}

export function workspaceViewLabel(view: WorkspaceView) {
  return view === "coach" ? BUSINESS_WORKSPACE_LABEL : "Personal workspace";
}

export function workspaceSwitchLabel(target: WorkspaceView) {
  return target === "coach" ? "Switch to business" : "Switch to personal";
}

export function workspaceProfileHref(
  actor: ActorSnapshot,
  view: WorkspaceView,
) {
  return view === "coach" &&
    actor.status === "authorized" &&
    (actor.coachAccessStatus === "approved" ||
      actor.coachAccessStatus === "demo")
    ? "/profile/coach"
    : "/profile";
}

export function workspaceSwitchHref(
  actor: ActorSnapshot,
  pathname: string,
  target: WorkspaceView,
) {
  const view = hasCoachWorkspace(actor) ? target : "athlete";
  const profile = workspaceProfileHref(actor, view);
  if (
    isProfilePath(pathname) &&
    (view === "athlete" || profile === "/profile/coach")
  )
    return profile;
  return workspaceHref(view);
}
