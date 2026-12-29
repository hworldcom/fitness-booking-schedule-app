import { PERSONAL_SETTINGS_PATH } from "@/auth/workspace-view";
import type { Metadata } from "next";
import { headers } from "next/headers";
import "@/features/coaches/website/public-profile-share.css";
import "@fontsource-variable/manrope";
import "@fontsource-variable/bricolage-grotesque";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";
import "./club-theme.css";
import "./authenticated-workspace.css";
import "@/components/communities-selector.css";
import "./client-sessions-workspace.css";
import "./workspace-section-navigation.css";
import "./my-sessions-navigation.css";
import "./coach-story.css";
import "./coach-discovery.css";
import "./coach-workspace.css";
import "./customer-workspace.css";
import "./account-menu.css";
import "./notifications.css";
import "./account-settings.css";
import "./authentication.css";
import "./public-marketplace-accessibility.css";
import "@/features/coaches/website/public-coach-website.css";
import "@/features/coaches/seven-day-schedule.css";
import "@/components/booking-site-first-session.css";
import "./public-page-theme.css";
import { ActorProvider } from "@/auth/client/actor-provider";
import { AuthSessionProvider } from "@/auth/client/session-provider";
import { Shell } from "@/components/shell";
import { AssistantProvider } from "@/assistant/client/assistant-provider";
import "@/app/assistant.css";
import "@/components/public-header.css";
import { initialAuthorizationState } from "@/server/authorization/service";
import { SIGNED_OUT_ACTOR } from "@/auth/actor-contracts";
import { SIGNED_OUT_AUTH_SESSION } from "@/auth/contracts";
import { personalPilotConfiguration } from "@/server/personal-pilot-config";
import { personalStartUrl } from "@/server/personal-pilot-paths";
import {
  STUDIO_DIRECTORY_PATH,
  STUDIO_PATH,
  studioPilotConfiguration,
} from "@/server/studio-pilot-config";
import { studioStartUrl } from "@/server/studio-pilot-paths";
import { StudioFrame } from "@/features/studio/studio-frame";
import { discoveryApplicationOrigin } from "@/server/discovery-pilot";
import { publicAnalyticsHost } from "@/features/public/analytics-policy";
import { PublicWebAnalytics } from "@/features/public/web-analytics";

export const metadata: Metadata = {
  title: {
    default: "MovX Club — Find training and classes",
    template: "%s | MovX Club",
  },
  description:
    "Discover coaches, book private training and find group classes near you.",
  referrer: "strict-origin",
  robots: { index: false, follow: false },
};
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const host = (await headers()).get("host");
  const pilotApplication = discoveryApplicationOrigin(host);
  const personalPilot = personalPilotConfiguration();
  const onPersonal = personalPilot?.personalHost === host;
  const studioPilot = studioPilotConfiguration();
  const onStudio = studioPilot?.studioHost === host;
  const workspaceCanonical = onStudio
    ? studioPilot.canonical
    : onPersonal
      ? personalPilot.canonical
      : undefined;
  const studioHref = onStudio
    ? STUDIO_PATH
    : studioPilot && (studioPilot.canonicalHost === host || onPersonal)
      ? studioStartUrl(studioPilot, STUDIO_PATH).href
      : undefined;
  const studioDirectoryHref = onStudio
    ? STUDIO_DIRECTORY_PATH
    : studioPilot && studioHref
      ? studioStartUrl(studioPilot, STUDIO_DIRECTORY_PATH).href
      : undefined;
  const myMovxHref =
    personalPilot && (personalPilot.canonicalHost === host || onStudio)
      ? personalStartUrl(personalPilot, "/sessions").href
      : undefined;
  const { session: initialSession, actor: initialActor } = pilotApplication
    ? { session: SIGNED_OUT_AUTH_SESSION, actor: SIGNED_OUT_ACTOR }
    : await initialAuthorizationState();
  const enableAnalytics =
    process.env.VERCEL_ENV === "production" &&
    process.env.MOVX_HOSTED_ENVIRONMENT === "prod" &&
    host === publicAnalyticsHost;

  const shell = onStudio ? (
    <StudioFrame>{children}</StudioFrame>
  ) : (
    <Shell discoveryApplicationOrigin={pilotApplication ?? undefined}>
      {children}
    </Shell>
  );
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <AuthSessionProvider
          initialSession={initialSession}
          guestOnly={Boolean(pilotApplication)}
          onWorkspaceHost={onPersonal || onStudio}
          myMovxHref={
            myMovxHref ??
            (onStudio ? `${studioPilot.canonical}/sessions` : undefined)
          }
          workspaceSignInHref={
            workspaceCanonical ? `${workspaceCanonical}/sign-in` : undefined
          }
          studioHref={studioHref}
          studioDirectoryHref={studioDirectoryHref}
          studioCanonicalOrigin={onStudio ? studioPilot.canonical : undefined}
          personalSettingsHref={
            onPersonal ? personalPilot.canonical + PERSONAL_SETTINGS_PATH : undefined
          }
        >
          <ActorProvider initialActor={initialActor}>
            {onPersonal || onStudio ? (
              shell
            ) : (
              <AssistantProvider>{shell}</AssistantProvider>
            )}
          </ActorProvider>
        </AuthSessionProvider>
        {enableAnalytics && <PublicWebAnalytics />}
      </body>
    </html>
  );
}
