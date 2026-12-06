import { assistantSpeechConfig } from "@/server/assistant/speech-config";
import { speechDependencies } from "@/server/assistant/speech-service";
import { speechHttp, speechStatus } from "@/server/assistant/speech-http";
import { assistantResponse } from "@/server/assistant/http";
import { assistantPressure } from "@/server/assistant/service";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;
export async function GET() {
  const config = assistantSpeechConfig();
  return config
    ? speechStatus(speechDependencies(config))
    : assistantResponse({ state: "unavailable" }, 503);
}
export async function POST(request: Request) {
  const config = assistantSpeechConfig(),
    origin = process.env.NEXT_PUBLIC_SITE_URL;
  return config && origin
    ? speechHttp(request, origin, speechDependencies(config), assistantPressure)
    : assistantResponse({ state: "unavailable" }, 503);
}
