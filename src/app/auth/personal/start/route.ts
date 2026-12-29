import { workspaceHandoffHandlers } from "@/server/auth/workspace-handoff";

const { start } = workspaceHandoffHandlers("personal");

export const GET = start;
export const POST = start;
