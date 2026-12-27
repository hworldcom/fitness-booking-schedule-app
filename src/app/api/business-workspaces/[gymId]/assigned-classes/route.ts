import { assignedGymClasses } from "@/server/communities/business-workspace-service";
import { workspaceResponse } from "../../_http";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ gymId: string }> },
) {
  const { gymId } = await params;
  return workspaceResponse(await assignedGymClasses(gymId));
}
