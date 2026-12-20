import { assistantSpeechConfig } from "@/server/assistant/speech-config";
import { withSpeechDependencies } from "@/server/assistant/speech-service";
import { speechHttp, speechStatus } from "@/server/assistant/speech-http";
import { assistantResponse } from "@/server/assistant/http";
import { assistantPressure } from "@/server/assistant/service";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;
export async function GET(request: Request) {
  const config = assistantSpeechConfig();
  return config
    ? withSpeechDependencies(
        config,
        (deps, timing) =>
          speechStatus(
            deps,
            timing,
            request.headers.get("x-assistant-scope") ?? undefined,
          ),
        "status",
      )
    : assistantResponse({ state: "unavailable" }, 503);
}
export async function POST(request: Request) {
  const config = assistantSpeechConfig(),
    origin = process.env.NEXT_PUBLIC_SITE_URL;
  return config && origin
    ? withSpeechDependencies(config, (deps, timing) =>
        speechHttp(request, origin, deps, assistantPressure, 60000, timing),
      )
    : assistantResponse({ state: "unavailable" }, 503);
}
