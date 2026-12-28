import "server-only";
import { personalPilotConfiguration } from "@/server/personal-pilot-config";
import { supabasePublicConfig } from "@/auth/config";

export function isSameApplicationOrigin(request: Request): boolean {
  const config = supabasePublicConfig();
  return config !== null && request.headers.get("origin") === config.siteUrl;
}

export function personalRequestConfiguration(request: Request) {
  const pilot = personalPilotConfiguration();
  return pilot && request.headers.get("host") === pilot.personalHost
    ? pilot
    : null;
}

// Opt in at each handler that serves both the canonical app and Personal.
export function isSameBookingWorkspaceOrigin(request: Request) {
  const pilot = personalRequestConfiguration(request);
  return pilot
    ? request.headers.get("origin") === pilot.personal
    : isSameApplicationOrigin(request);
}
