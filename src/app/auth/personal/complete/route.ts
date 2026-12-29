import { workspaceHandoffHandlers } from "@/server/auth/workspace-handoff";

const { complete } = workspaceHandoffHandlers("personal");

export const GET = complete;
export const POST = complete;
