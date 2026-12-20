import { assistantConfig } from "@/server/assistant/config";
import { assistantPressure, assistantStatus } from "@/server/assistant/service";
import { assistantHttp, assistantResponse } from "@/server/assistant/http";
import { createAssistantRequest } from "@/server/assistant/request-dependencies";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(request: Request) {
  const search = new URL(request.url).searchParams;
  const workspace = search.get("workspace");
  if (workspace !== null && workspace !== "athlete" && workspace !== "coach")
    return assistantResponse({ state: "denied" }, 400);
  return assistantResponse(
    await assistantStatus(
      search.get("recover") === "1",
      workspace ?? undefined,
    ),
  );
}
export async function POST(request: Request) {
  const config = assistantConfig(),
    origin = process.env.NEXT_PUBLIC_SITE_URL;
  if (!config || !origin)
    return assistantResponse({ state: "unavailable" }, 503);
  try {
    const lease = await createAssistantRequest(config);
    return await assistantHttp(
      request,
      origin,
      lease.dependencies,
      assistantPressure,
      45000,
      undefined,
      lease.close,
    );
  } catch {
    return assistantResponse({ state: "unavailable" }, 503);
  }
}
