import type { BeforeSendEvent } from "@vercel/analytics/react";

export const publicAnalyticsHost = "movx.club";
export const publicAnalyticsPaths = new Set([
  "/",
  "/explore",
  "/explore/communities",
  "/how-it-works",
  "/create-community",
]);

export function sanitizePublicPageView(
  event: BeforeSendEvent,
  documentReferrer: string,
): BeforeSendEvent | null {
  if (event.type !== "pageview") return null;

  try {
    const url = new URL(event.url);
    if (
      url.origin !== `https://${publicAnalyticsHost}` ||
      !publicAnalyticsPaths.has(url.pathname)
    ) {
      return null;
    }

    // The SDK handles referrers separately from the page URL.
    if (documentReferrer) {
      const referrer = new URL(documentReferrer);
      if (referrer.href !== `${referrer.origin}/`) return null;
    }

    return { type: "pageview", url: `${url.origin}${url.pathname}` };
  } catch {
    return null;
  }
}
