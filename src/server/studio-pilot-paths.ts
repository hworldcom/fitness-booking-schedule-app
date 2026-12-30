import { safeReturnTo } from "@/auth/return-to";
import {
  businessWorkspaceHref,
  type BusinessWorkspace,
  type BusinessWorkspacePage,
} from "@/domain/business-workspaces";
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

export function studioWorkspaceHref(
  workspace: BusinessWorkspace,
  pilot: Pick<StudioPilot, "canonical">,
) {
  const href = businessWorkspaceHref(workspace);
  return workspace.role === "instructor" ? href : pilot.canonical + href;
}

export function automaticStudioWorkspaceHref(
  page: BusinessWorkspacePage,
  query: { after?: string | string[]; view?: string | string[] },
  pilot: Pick<StudioPilot, "canonical">,
) {
  if (
    query.after !== undefined ||
    query.view === "workspaces" ||
    page.nextAfter !== null ||
    page.workspaces.length !== 1
  ) {
    return null;
  }
  return studioWorkspaceHref(page.workspaces[0], pilot);
}
