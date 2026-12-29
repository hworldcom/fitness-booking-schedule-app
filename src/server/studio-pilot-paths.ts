import { safeReturnTo } from "@/auth/return-to";
import {
  STUDIO_PATH,
  STUDIO_START_PATH,
  type StudioPilot,
} from "./studio-pilot-config";

export function isStudioInstructorPath(path: string) {
  return /^\/gym-workspace\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/assigned-classes$/i.test(
    path,
  );
}

export function isStudioPath(path: string) {
  return path === STUDIO_PATH || isStudioInstructorPath(path);
}

export function studioReturnTo(
  value: string | null,
  pilot: Pick<StudioPilot, "studio">,
) {
  const safe = safeReturnTo(value, pilot.studio);
  return isStudioPath(new URL(safe, pilot.studio).pathname)
    ? safe
    : STUDIO_PATH;
}

export function studioStartUrl(pilot: StudioPilot, returnTo: string) {
  const start = new URL(STUDIO_START_PATH, pilot.studio);
  start.searchParams.set("returnTo", studioReturnTo(returnTo, pilot));
  return start;
}
