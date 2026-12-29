import { workspaceHandoffHandlers } from "@/server/auth/workspace-handoff";

const { start } = workspaceHandoffHandlers("studio");

export const GET = start;
export const POST = start;
