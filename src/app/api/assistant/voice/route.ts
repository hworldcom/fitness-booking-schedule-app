import { assistantVoiceConfig } from "@/server/assistant/voice-config";
import { withVoiceDependencies } from "@/server/assistant/voice-service";
import { voiceHttp, voiceStatus } from "@/server/assistant/voice-http";
import { assistantResponse } from "@/server/assistant/http";
import { assistantPressure } from "@/server/assistant/service";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(request: Request) {
  const config = assistantVoiceConfig();
  return config
    ? withVoiceDependencies(
        config,
        (deps, timing) =>
          voiceStatus(
            deps,
            timing,
            request.headers.get("x-assistant-scope") ?? undefined,
          ),
        "voice-status",
      )
    : assistantResponse({ state: "unavailable" }, 503);
}
export async function POST(request: Request) {
  const config = assistantVoiceConfig(),
    origin = process.env.NEXT_PUBLIC_SITE_URL;
  return config && origin
    ? withVoiceDependencies(config, (deps, timing) =>
        voiceHttp(request, origin, deps, assistantPressure, 30000, timing),
      )
    : assistantResponse({ state: "unavailable" }, 503);
}
