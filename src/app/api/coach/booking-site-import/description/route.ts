import { supabasePublicConfig } from "@/auth/config";
import { assistantConfig } from "@/server/assistant/config";
import { AssistantError } from "@/server/assistant/contracts";
import { createMessageTiming } from "@/server/assistant/message-timing";
import { openAIProvider } from "@/server/assistant/providers/openai";
import { createBookingDescriptionRequest } from "@/server/assistant/request-dependencies";
import { assistantPressure } from "@/server/assistant/service";
import {
  bookingSiteDescriptionHttp,
  generateBookingSiteDescription,
} from "@/server/coaches/booking-site-description";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const config = assistantConfig(process.env, "booking-description");
  const timing = createMessageTiming({
    now: () => performance.now(),
    report: (value) =>
      console.info("booking-site-description-timing", JSON.stringify(value)),
  });
  const response = await bookingSiteDescriptionHttp(
    request,
    supabasePublicConfig()?.siteUrl,
    config
      ? async (input, signal) => {
          let lease:
            | Awaited<ReturnType<typeof createBookingDescriptionRequest>>
            | undefined;
          let outcome = "unavailable";
          try {
            if (signal.aborted) throw new AssistantError("cancelled");
            lease = await createBookingDescriptionRequest(config);
            const description = await generateBookingSiteDescription(
              input,
              signal,
              {
                ...lease.dependencies,
                checkBudgetWorker: lease.checkBudgetWorker,
              },
              openAIProvider(config.key, fetch, "booking-description"),
              assistantPressure,
              timing,
            );
            outcome = "ready";
            return description;
          } catch (error) {
            if (error instanceof AssistantError) outcome = error.code;
            throw error;
          } finally {
            timing.mark("connections-close");
            await lease?.close();
            timing.finish(outcome);
          }
        }
      : null,
  );
  return timing.attach(response);
}
