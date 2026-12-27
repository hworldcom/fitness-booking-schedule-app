import { businessWorkspaces } from "@/server/communities/business-workspace-service";
import { workspaceResponse } from "./_http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const cursors = new URL(request.url).searchParams.getAll("after");
  if (cursors.length > 1) return workspaceResponse({ status: "invalid" });
  return workspaceResponse(await businessWorkspaces(cursors[0] ?? null));
}
