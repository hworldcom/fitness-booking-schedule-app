import { workspaceHandoffHandlers } from "@/server/auth/workspace-handoff";

const { authorize } = workspaceHandoffHandlers("personal");

export const GET = authorize;
export const POST = authorize;
