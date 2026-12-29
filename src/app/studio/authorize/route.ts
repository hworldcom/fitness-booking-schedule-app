import { workspaceHandoffHandlers } from "@/server/auth/workspace-handoff";

const { authorize } = workspaceHandoffHandlers("studio");

export const GET = authorize;
export const POST = authorize;
