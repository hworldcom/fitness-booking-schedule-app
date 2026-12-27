import { isCanonicalUuid } from "./coach-bookings";
import { assignedGymWorkspacePath, gymWorkspacePath } from "./gym-workspace";

export type GymBusinessWorkspace = Readonly<{
  kind: "gym";
  id: string;
  name: string;
  role: "owner" | "instructor";
}>;

export type BusinessWorkspace =
  | Readonly<{ kind: "coach"; id: string; name: string; role: "owner" }>
  | GymBusinessWorkspace;

export type BusinessWorkspacePage = Readonly<{
  workspaces: readonly BusinessWorkspace[];
  nextAfter: string | null;
}>;

export type AssignedGymClasses = Readonly<{
  workspace: GymBusinessWorkspace & { role: "instructor" };
  classes: readonly Readonly<{
    id: string;
    name: string;
    startsAt: string;
    durationMinutes: number;
    status: "published" | "unpublished" | "cancelled";
  }>[];
}>;
export type CurrentBusinessWorkspace =
  | Readonly<{ kind: "coach" }>
  | Readonly<{ kind: "gym"; id: string; name: string }>;

export function businessWorkspaceHref(workspace: BusinessWorkspace) {
  if (workspace.kind === "coach") return "/coach";
  return workspace.role === "owner"
    ? gymWorkspacePath("activities", workspace.id)
    : assignedGymWorkspacePath(workspace.id);
}

function isBusinessWorkspace(value: unknown): value is BusinessWorkspace {
  if (!value || typeof value !== "object") return false;
  const workspace = value as Record<string, unknown>;
  return (
    typeof workspace.id === "string" &&
    isCanonicalUuid(workspace.id) &&
    typeof workspace.name === "string" &&
    workspace.name.trim().length > 0 &&
    ((workspace.kind === "coach" && workspace.role === "owner") ||
      (workspace.kind === "gym" &&
        (workspace.role === "owner" || workspace.role === "instructor")))
  );
}

export function parseBusinessWorkspacePage(
  value: unknown,
): BusinessWorkspacePage | null {
  if (!value || typeof value !== "object") return null;
  const { workspaces, nextAfter } = value as Record<string, unknown>;
  if (
    !Array.isArray(workspaces) ||
    workspaces.length > 51 ||
    !workspaces.every(isBusinessWorkspace) ||
    !(
      nextAfter === null ||
      (typeof nextAfter === "string" && isCanonicalUuid(nextAfter))
    )
  )
    return null;

  return { workspaces, nextAfter };
}
