import { assistantVoiceConfig } from "@/server/assistant/voice-config";
import { voiceDependencies } from "@/server/assistant/voice-service";
import { voiceHttp, voiceStatus } from "@/server/assistant/voice-http";
import { assistantResponse } from "@/server/assistant/http";
import { assistantPressure } from "@/server/assistant/service";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET() {
  const config = assistantVoiceConfig();
  return config
    ? voiceStatus(voiceDependencies(config))
    : assistantResponse({ state: "unavailable" }, 503);
}
export async function POST(request: Request) {
  const config = assistantVoiceConfig(),
    origin = process.env.NEXT_PUBLIC_SITE_URL;
  return config && origin
    ? voiceHttp(request, origin, voiceDependencies(config), assistantPressure)
    : assistantResponse({ state: "unavailable" }, 503);
}
