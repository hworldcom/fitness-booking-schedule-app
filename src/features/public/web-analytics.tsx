"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/react";
import { usePathname } from "next/navigation";
import {
  publicAnalyticsPaths,
  sanitizePublicPageView,
} from "./analytics-policy";

function beforeSend(event: BeforeSendEvent) {
  return sanitizePublicPageView(event, document.referrer);
}

export function PublicWebAnalytics() {
  const path = usePathname();
  // Use the public pathname for grouping so query parameters cannot name routes.
  return publicAnalyticsPaths.has(path) ? (
    <Analytics
      beforeSend={beforeSend}
      framework="next"
      path={path}
      route={path}
      basePath={process.env.NEXT_PUBLIC_VERCEL_OBSERVABILITY_BASEPATH}
      configString={process.env.NEXT_PUBLIC_VERCEL_OBSERVABILITY_CLIENT_CONFIG}
    />
  ) : null;
}
