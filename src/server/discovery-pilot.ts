import { NextResponse, type NextRequest } from "next/server";
import { discoveryExplorePaths, explorePaths } from "@/explore/contracts";
import { MAPLIBRE_WORKER_URL } from "@/location/providers/maplibre";
import {
  discoveryPilotConfiguration,
  UAT_DISCOVERY_HOST,
  type PilotEnvironment,
} from "./discovery-pilot-config";

function discoveryPilotForHost(
  host: string | null,
  environment?: PilotEnvironment,
) {
  const pilot = discoveryPilotConfiguration(environment);
  return pilot && host?.toLowerCase() === pilot.host ? pilot : null;
}

export function discoveryApplicationOrigin(
  host: string | null,
  environment?: PilotEnvironment,
) {
  return discoveryPilotForHost(host, environment)?.application ?? null;
}

const publicMediaRoutes = [
  /^\/api\/coaches\/portraits\/[^/]+$/,
  /^\/api\/coaches\/[^/]+\/website\/banner\/(?:card|hero)$/,
  /^\/api\/coaches\/[^/]+\/media\/photos\/[^/]+\/(?:thumbnail|full)$/,
  /^\/api\/events\/group-[a-f0-9]{32}\/banner\/(?:card|hero)$/,
];

function isPublicExploreResource(url: Pick<URL, "pathname" | "searchParams">) {
  const path = url.pathname;
  if (
    path === explorePaths.communities ||
    path === "/_next/image" ||
    path === "/favicon.ico" ||
    path === "/icon.svg" ||
    path === MAPLIBRE_WORKER_URL ||
    path.startsWith("/images/") ||
    publicMediaRoutes.some((pattern) => pattern.test(path))
  )
    return true;

  const view = url.searchParams.get("view");
  return (
    /^\/api\/event-photos\/[^/]+\/[^/]+$/.test(path) &&
    url.searchParams.has("slot") &&
    (view === "public" || view === "community")
  );
}

function discoveryGuestHeaders(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  headers.delete("authorization");
  return headers;
}

export function discoveryPilotResponse(
  request: NextRequest,
  environment?: PilotEnvironment,
) {
  const host = request.headers.get("host");
  const pilot = discoveryPilotForHost(host, environment);
  const unavailable = () =>
    new NextResponse(null, {
      status: 404,
      headers: { "cache-control": "no-store" },
    });

  if (!pilot)
    return host?.toLowerCase() === UAT_DISCOVERY_HOST ? unavailable() : null;

  if (request.method !== "GET" && request.method !== "HEAD")
    return new NextResponse(null, {
      status: 405,
      headers: { allow: "GET, HEAD", "cache-control": "no-store" },
    });

  const url = request.nextUrl;
  if (url.pathname === explorePaths.activities) {
    const destination = new URL(
      discoveryExplorePaths.activities,
      pilot.discovery,
    );
    destination.search = url.search;
    return NextResponse.redirect(destination);
  }

  if (url.pathname === discoveryExplorePaths.activities) {
    const destination = new URL(explorePaths.activities, pilot.discovery);
    destination.search = url.search;
    return NextResponse.rewrite(destination, {
      request: { headers: discoveryGuestHeaders(request) },
    });
  }

  if (isPublicExploreResource(url)) {
    return NextResponse.next({
      request: { headers: discoveryGuestHeaders(request) },
    });
  }

  if (/^\/(?:api|auth|_next)(?:\/|$)/.test(url.pathname)) return unavailable();

  const destination = new URL(pilot.application);
  destination.pathname = url.pathname;
  destination.search = url.search;
  return NextResponse.redirect(destination);
}
