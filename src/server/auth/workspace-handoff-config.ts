import {
  PERSONAL_AUTHORIZE_PATH,
  PERSONAL_BOOKINGS_PATH,
  PERSONAL_COMPLETE_PATH,
  personalPilotConfiguration,
  personalSessionCookie,
} from "@/server/personal-pilot-config";
import { personalReturnTo } from "@/server/personal-pilot-paths";
import {
  STUDIO_AUTHORIZE_PATH,
  STUDIO_COMPLETE_PATH,
  STUDIO_PATH,
  studioPilotConfiguration,
  studioSessionCookie,
} from "@/server/studio-pilot-config";
import { studioReturnTo } from "@/server/studio-pilot-paths";
import type { SessionWorkspace } from "./workspace-session";

export type WorkspaceHandoff = Readonly<{
  workspace: SessionWorkspace;
  origin: string;
  host: string;
  canonical: string;
  canonicalHost: string;
  secure: boolean;
  sessionCookie: string;
  landingPath: string;
  authorizePath: string;
  completePath: string;
  label: "My MovX" | "Studio";
  destinationLabel: "My bookings" | "Studio";
  returnTo: (value: string | null) => string;
}>;

export function workspaceHandoff(
  workspace: SessionWorkspace,
): WorkspaceHandoff | null {
  if (workspace === "personal") {
    const pilot = personalPilotConfiguration();
    return pilot
      ? {
          workspace,
          origin: pilot.personal,
          host: pilot.personalHost,
          canonical: pilot.canonical,
          canonicalHost: pilot.canonicalHost,
          secure: pilot.secure,
          sessionCookie: personalSessionCookie(pilot),
          landingPath: PERSONAL_BOOKINGS_PATH,
          authorizePath: PERSONAL_AUTHORIZE_PATH,
          completePath: PERSONAL_COMPLETE_PATH,
          label: "My MovX",
          destinationLabel: "My bookings",
          returnTo: (value) => personalReturnTo(value, pilot),
        }
      : null;
  }

  const pilot = studioPilotConfiguration();
  return pilot
    ? {
        workspace,
        origin: pilot.studio,
        host: pilot.studioHost,
        canonical: pilot.canonical,
        canonicalHost: pilot.canonicalHost,
        secure: pilot.secure,
        sessionCookie: studioSessionCookie(pilot),
        landingPath: STUDIO_PATH,
        authorizePath: STUDIO_AUTHORIZE_PATH,
        completePath: STUDIO_COMPLETE_PATH,
        label: "Studio",
        destinationLabel: "Studio",
        returnTo: (value) => studioReturnTo(value, pilot),
      }
    : null;
}

export function workspaceHandoffForHost(host: string | null) {
  const personal = workspaceHandoff("personal");
  if (personal?.host === host) return personal;
  const studio = workspaceHandoff("studio");
  return studio?.host === host ? studio : null;
}
