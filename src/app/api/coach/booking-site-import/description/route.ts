import { supabasePublicConfig } from "@/auth/config";
import { publicDescriptionDraftRoute } from "@/server/coaches/public-description-draft-route";

export const runtime = "nodejs";
export const maxDuration = 60;

export function POST(request: Request) {
  return publicDescriptionDraftRoute(
    request,
    "coach",
    supabasePublicConfig()?.siteUrl,
  );
}
