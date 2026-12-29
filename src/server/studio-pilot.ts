import { NextResponse, type NextRequest } from "next/server";
import {
  workspacePrivateHeaders,
  workspaceRedirect,
} from "@/server/auth/workspace-flow";
import { readWorkspaceSession } from "@/server/auth/workspace-session";
import {
  STUDIO_AUTHORIZE_PATH,
  STUDIO_COMPLETE_PATH,
  STUDIO_PATH,
  STUDIO_START_PATH,
  UAT_STUDIO_HOST,
  studioPilotConfiguration,
  studioSessionCookie,
} from "./studio-pilot-config";
import { isStudioPath, studioStartUrl } from "./studio-pilot-paths";

const readRoutes = new Set([
  "/api/auth/session",
  "/api/auth/actor",
  "/api/profile/avatar",
  "/api/business-workspaces",
  "/favicon.ico",
  "/icon.svg",
]);

function passStudio(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete("authorization");
  return NextResponse.next({
    request: { headers },
    headers: { ...workspacePrivateHeaders, "referrer-policy": "same-origin" },
  });
}

export async function studioPilotResponse(request: NextRequest) {
  const host = request.headers.get("host");
  const pilot = studioPilotConfiguration();
  const denied = (status = 404) =>
    new NextResponse(null, { status, headers: workspacePrivateHeaders });
  if (!pilot || pilot.studioHost !== host)
    return host?.toLowerCase() === UAT_STUDIO_HOST ? denied() : null;

  const { pathname, search } = request.nextUrl;
  const reading = request.method === "GET" || request.method === "HEAD";
  if (!reading) {
    if (request.headers.get("origin") !== pilot.studio) return denied(403);
    if (
      request.method === "POST" &&
      (pathname === STUDIO_START_PATH ||
        pathname === STUDIO_COMPLETE_PATH ||
        pathname === "/api/auth/operations")
    )
      return passStudio(request);
    return denied(405);
  }

  if (
    pathname === STUDIO_START_PATH ||
    pathname === STUDIO_COMPLETE_PATH ||
    readRoutes.has(pathname) ||
    pathname.startsWith("/images/") ||
    /^\/api\/coaches\/portraits\/[^/]+$/.test(pathname) ||
    /^\/api\/business-workspaces\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/assigned-classes$/i.test(
      pathname,
    )
  )
    return passStudio(request);
  if (
    pathname === STUDIO_AUTHORIZE_PATH ||
    /^\/(?:api|auth|_next)(?:\/|$)/.test(pathname)
  )
    return denied();

  if (isStudioPath(pathname)) {
    try {
      const session = await readWorkspaceSession(
        "studio",
        request.cookies.get(studioSessionCookie(pilot))?.value,
      );
      if (!session)
        return workspaceRedirect(studioStartUrl(pilot, pathname + search), 307);
    } catch {
      return passStudio(request);
    }
    return passStudio(request);
  }

  const destination = new URL(
    pathname === "/" ? pilot.studio : pilot.canonical,
  );
  destination.pathname = pathname === "/" ? STUDIO_PATH : pathname;
  destination.search = search;
  return workspaceRedirect(destination, 307);
}
