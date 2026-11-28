import { assistantConfig } from "@/server/assistant/config";
import {
  assistantDependencies,
  assistantPressure,
  assistantStatus,
} from "@/server/assistant/service";
import { assistantHttp, assistantResponse } from "@/server/assistant/http";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET() {
  return assistantResponse(await assistantStatus());
}
export async function POST(request: Request) {
  const config = assistantConfig(),
    origin = process.env.NEXT_PUBLIC_SITE_URL;
  if (!config || !origin)
    return assistantResponse({ state: "unavailable" }, 503);
  return assistantHttp(
    request,
    origin,
    assistantDependencies(config),
    assistantPressure,
  );
}
