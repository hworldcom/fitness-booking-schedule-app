import type { AssistantRequest } from "@/domain/assistant";
export const assistantName = "MovX AI";

export function assistantContext(path: string): AssistantRequest["context"] {
  if (path.includes("external")) return "external-athletes";
  if (path.includes("session-types")) return "session-types";
  if (path.includes("location")) return "locations";
  return "general";
}
