import { supabasePublicConfig } from "@/auth/config";
import { personalRequestConfiguration } from "@/server/auth/request-origin";
import { currentNotificationCommand } from "@/server/notifications/service";
import { notificationHandlers } from "@/server/notifications/http";
export const dynamic = "force-dynamic";
const handlers = notificationHandlers(
  currentNotificationCommand,
  (request) =>
    personalRequestConfiguration(request)?.personal ??
    supabasePublicConfig()?.siteUrl,
);
export const GET = handlers.GET;
export const POST = handlers.POST;
