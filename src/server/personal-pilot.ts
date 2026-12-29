import { NextResponse, type NextRequest } from "next/server";
import {
  workspacePrivateHeaders,
  workspaceRedirect,
} from "@/server/auth/workspace-flow";
import { readWorkspaceSession } from "@/server/auth/workspace-session";
import {
  PERSONAL_AUTHORIZE_PATH,
  PERSONAL_BOOKINGS_PATH,
  PERSONAL_COMPLETE_PATH,
  PERSONAL_POST_HEADER,
  PERSONAL_START_PATH,
  personalPilotConfiguration,
  personalSessionCookie,
  UAT_PERSONAL_HOST,
  type PersonalPilot,
} from "./personal-pilot-config";
import {
  isPersonalBookingPath,
  personalStartUrl,
} from "./personal-pilot-paths";

const readRoutes = new Set([
  "/api/auth/session",
  "/api/auth/actor",
  "/api/profile/avatar",
  "/api/notifications",
  "/api/messages",
  "/api/session-bookings",
]);
const writeRoutes = new Set([
  "/api/auth/operations",
  "/api/notifications",
  "/api/messages",
  "/api/session-notes",
]);

function apiAccess(request: NextRequest, reading: boolean) {
  const { pathname, searchParams, search } = request.nextUrl;
  if (!reading) return request.method === "POST" && writeRoutes.has(pathname);
  if (pathname === "/api/session-bookings")
    return searchParams.has("bookingId") && !searchParams.has("options");
  if (pathname === "/api/messages") return search === "";
  return (
    readRoutes.has(pathname) ||
    /^\/api\/coaches\/portraits\/[^/]+$/.test(pathname)
  );
}

function passPersonal(request: NextRequest, action = false) {
  const headers = new Headers(request.headers);
  headers.delete("authorization");
  headers.delete(PERSONAL_POST_HEADER);
  if (action) headers.set(PERSONAL_POST_HEADER, "1");
  return NextResponse.next({
    request: { headers },
    headers: { ...workspacePrivateHeaders, "referrer-policy": "same-origin" },
  });
}

export function personalPilotOnHost(
  host: string | null,
  pilot = personalPilotConfiguration(),
): PersonalPilot | null {
  return pilot && host === pilot.personalHost ? pilot : null;
}

export async function personalPilotResponse(request: NextRequest) {
  const host = request.headers.get("host");
  const pilot = personalPilotOnHost(host);
  const denied = (status = 404) =>
    new NextResponse(null, { status, headers: workspacePrivateHeaders });
  if (!pilot)
    return host?.toLowerCase() === UAT_PERSONAL_HOST ? denied() : null;

  const { pathname, search } = request.nextUrl;
  const reading = request.method === "GET" || request.method === "HEAD";
  if (!reading && request.headers.get("origin") !== pilot.personal)
    return denied(403);

  if (pathname === PERSONAL_START_PATH || pathname === PERSONAL_COMPLETE_PATH)
    return reading || request.method === "POST"
      ? passPersonal(request)
      : denied(405);
  if (pathname === PERSONAL_AUTHORIZE_PATH) return denied();

  if (apiAccess(request, reading)) return passPersonal(request);
  if (
    pathname === "/_next/image" ||
    pathname === "/favicon.ico" ||
    pathname === "/icon.svg" ||
    pathname.startsWith("/images/")
  )
    return reading ? passPersonal(request) : denied(405);
  if (/^\/(?:api|auth|_next)(?:\/|$)/.test(pathname)) return denied();

  if (isPersonalBookingPath(pathname)) {
    if (!reading)
      return request.method === "POST"
        ? passPersonal(request, true)
        : denied(405);
    // Expired grants must re-enter the handoff even if a stale cookie remains.
    try {
      const session = await readWorkspaceSession(
        "personal",
        request.cookies.get(personalSessionCookie(pilot))?.value,
      );
      if (!session)
        return workspaceRedirect(
          personalStartUrl(pilot, pathname + search),
          307,
        );
    } catch {
      return passPersonal(request);
    }
    return passPersonal(request);
  }

  if (!reading) return denied(405);
  if (pathname === "/")
    return workspaceRedirect(
      new URL(PERSONAL_BOOKINGS_PATH + search, pilot.personal),
      307,
    );

  const destination = new URL(pilot.canonical);
  destination.pathname = pathname;
  destination.search = search;
  return workspaceRedirect(destination, 307);
}
