import { supabasePublicConfig } from "@/auth/config";
import { parseSessionDescriptionInput } from "@/domain/session-description";
import { assistantConfig } from "@/server/assistant/config";
import { openAIProvider } from "@/server/assistant/providers/openai";
import { createBookingDescriptionRequest } from "@/server/assistant/request-dependencies";
import { assistantPressure } from "@/server/assistant/service";
import {
  descriptionDraftHttp,
  generateDescriptionDraft,
} from "@/server/coaches/booking-site-description";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  // The local booking-site-only financial caller is rejected by this purpose.
  const config =
    process.env.MOVX_SESSION_DESCRIPTION_AI_ENABLED === "true"
      ? assistantConfig()
      : null;
  return descriptionDraftHttp(
    request,
    supabasePublicConfig()?.siteUrl,
    config
      ? async (input, signal) => {
          const request = await createBookingDescriptionRequest(config);
          try {
            return await generateDescriptionDraft(
              input,
              signal,
              {
                ...request.dependencies,
                checkBudgetWorker: request.checkBudgetWorker,
              },
              openAIProvider(config.key, fetch, "session-description"),
              assistantPressure,
            );
          } finally {
            await request.close();
          }
        }
      : null,
    parseSessionDescriptionInput,
    12 * 1024,
  );
}
