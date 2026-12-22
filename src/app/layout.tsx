import type { Metadata } from "next";
import { headers } from "next/headers";
import "@/features/coaches/website/public-profile-share.css";
import "@fontsource-variable/manrope";
import "@fontsource-variable/bricolage-grotesque";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";
import "./club-theme.css";
import "./authenticated-workspace.css";
import "./client-sessions-workspace.css";
import "./workspace-section-navigation.css";
import "./my-sessions-navigation.css";
import "./coming-soon.css";
import "./coach-story.css";
import "./coach-discovery.css";
import "./coach-workspace.css";
import "./customer-workspace.css";
import "@/features/messages/messages.css";
import "@/features/reviews/reviews.css";
import "./account-menu.css";
import "./notifications.css";
import "./account-settings.css";
import "@/features/account/google-calendar-connection.css";
import "./authentication.css";
import "./public-marketplace-accessibility.css";
import "./coach-directory-cards.css";
import "@/features/coaches/website/public-coach-website.css";
import "@/features/coaches/seven-day-schedule.css";
import "@/components/booking-site-first-session.css";
import "./public-page-theme.css";
import "./explore-discovery.css";
import "./home-discovery.css";
import { ActorProvider } from "@/auth/client/actor-provider";
import { AuthSessionProvider } from "@/auth/client/session-provider";
import { Shell } from "@/components/shell";
import { AssistantProvider } from "@/assistant/client/assistant-provider";
import "@/app/assistant.css";
import "@/components/public-header.css";
import { initialAuthorizationState } from "@/server/authorization/service";
import { publicAnalyticsHost } from "@/features/public/analytics-policy";
import { PublicWebAnalytics } from "@/features/public/web-analytics";

export const metadata: Metadata = {
  title: {
    default: "MovX Club — Find training. Build your routine.",
    template: "%s | MovX Club",
  },
  description:
    "Discover coaches and group sessions, plan your weekly workouts and recovery, and track your activity in one personal calendar.",
  referrer: "strict-origin",
  robots: { index: false, follow: false },
};
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { session: initialSession, actor: initialActor } =
    await initialAuthorizationState();
  const enableAnalytics =
    process.env.VERCEL_ENV === "production" &&
    process.env.MOVX_HOSTED_ENVIRONMENT === "prod" &&
    (await headers()).get("host") === publicAnalyticsHost;

  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <AuthSessionProvider initialSession={initialSession}>
          <ActorProvider initialActor={initialActor}>
            <AssistantProvider>
              <Shell>{children}</Shell>
            </AssistantProvider>
          </ActorProvider>
        </AuthSessionProvider>
        {enableAnalytics && <PublicWebAnalytics />}
      </body>
    </html>
  );
}
