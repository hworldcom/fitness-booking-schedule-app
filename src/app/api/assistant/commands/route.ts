import { assistantConfig } from "@/server/assistant/config";
import { assistantDependencies } from "@/server/assistant/service";
import { assistantResponse } from "@/server/assistant/http";
import { assistantCommandHttp } from "@/server/assistant/command-http";
import { stageOneCommand } from "@/server/assistant/stage-one";
import { revalidatePath } from "next/cache";
import { assistantRecord, assistantUuid } from "@/domain/assistant";
import { deliverOwnedInvitation } from "@/server/notifications/invitations";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const config = assistantConfig(),
    origin = process.env.NEXT_PUBLIC_SITE_URL;
  if (!config || !origin)
    return assistantResponse({ state: "unavailable" }, 503);
  return assistantCommandHttp(
    request,
    origin,
    assistantDependencies(config).authorize,
    stageOneCommand,
    async (_principal, result) => {
      for (const path of [
        "/coach",
        "/coach/session-types",
        "/profile/coach",
        "/coach/athletes",
        "/coach/athletes/external",
      ])
        revalidatePath(path);
      revalidatePath("/coaches/[slug]", "page");
      revalidatePath("/[handle]", "page");
      if (
        assistantRecord(result.data) &&
        assistantRecord(result.data.invitation) &&
        assistantUuid(result.data.invitation.id) &&
        result.data.invitation.delivery === "queued"
      )
        await deliverOwnedInvitation(result.data.invitation.id);
    },
  );
}
export const POST = GET;
