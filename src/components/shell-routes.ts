import type { ActorSnapshot } from "@/auth/actor-contracts";
import { GET_STARTED_PATH } from "@/auth/return-to";
import { isProfilePath, PERSONAL_SETTINGS_PATH } from "@/auth/workspace-view";
import { isPublicCoachProfilePath } from "@/domain/coach-public-url";
import {
  CREATE_COMMUNITY_PATH,
  GYM_APPLICATION_PATH,
  isGymProfilePath,
} from "@/domain/gym-community";
import {
  GYM_INVITATION_PREFIX,
  GYM_WORKSPACE_PATH,
  isGymBookingPath,
} from "@/domain/gym-workspace";
import { GUIDE_PATHS, HOW_IT_WORKS_PATH } from "@/domain/public-guides";
import { explorePaths } from "@/explore/contracts";

export const GROUP_SESSION_CREATION_PATH = "/coach/events/new";

const publicBrowsingPaths = new Set([
  "/",
  "/coming-soon/app",
  HOW_IT_WORKS_PATH,
  ...Object.values(GUIDE_PATHS),
  "/privacy",
]);

const publicAuthenticationPaths = new Set([
  GET_STARTED_PATH,
  CREATE_COMMUNITY_PATH,
  "/create-community/coach",
  "/sign-in",
  "/register",
  "/check-email",
  "/forgot-password",
  "/reset-password",
  "/complete-profile",
  "/auth/confirm",
]);

export function isPublicAuthenticationPath(path: string) {
  return publicAuthenticationPaths.has(path);
}

export function isExplorePath(path: string) {
  return path === explorePaths.activities || path === explorePaths.communities;
}

export function isPublicBrowsingPath(path: string) {
  return (
    publicBrowsingPaths.has(path) ||
    isExplorePath(path) ||
    isGymProfilePath(path) ||
    isGymBookingPath(path) ||
    isPublicCoachProfilePath(path) ||
    /^\/events\/[^/]+$/u.test(path)
  );
}

export function isPublicMarketplacePath(path: string) {
  return (
    path === GYM_APPLICATION_PATH ||
    path === GYM_WORKSPACE_PATH ||
    path.startsWith(`${GYM_WORKSPACE_PATH}/`) ||
    path.startsWith(GYM_INVITATION_PREFIX) ||
    isPublicAuthenticationPath(path) ||
    isPublicBrowsingPath(path)
  );
}

export function shouldRenderMobileNavigation(
  actor: ActorSnapshot,
  path: string,
) {
  if (
    path === GROUP_SESSION_CREATION_PATH ||
    path === "/messages" ||
    path === "/account" ||
    (path === PERSONAL_SETTINGS_PATH && actor.status !== "authorized") ||
    isProfilePath(path)
  )
    return false;
  return (
    !isPublicMarketplacePath(path) ||
    (actor.status === "authorized" && isPublicBrowsingPath(path))
  );
}
