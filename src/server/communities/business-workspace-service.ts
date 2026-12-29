import "server-only";
import type {
  AssignedGymClasses,
  BusinessWorkspace,
  BusinessWorkspacePage,
} from "@/domain/business-workspaces";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import { withAuthorizedActor } from "@/server/authorization/service";
import { currentActorProjection } from "@/server/db/authorization/repository";
import {
  assignedGymClassesRecord,
  gymWorkspaceEntries,
} from "@/server/db/communities/business-workspace-repository";

const GYM_WORKSPACE_PAGE_SIZE = 50;

type WorkspaceRead<T> =
  | Readonly<{ status: "ready"; value: T }>
  | Readonly<{
      status: "invalid" | "signed-out" | "forbidden" | "unavailable";
    }>;

export async function businessWorkspaceDirectory(after: string | null) {
  if (after !== null && !isCanonicalUuid(after))
    return { status: "invalid" } as const;

  return withAuthorizedActor(
    async (transaction, actor) => {
      const gyms = await gymWorkspaceEntries(transaction, after);
      const workspaces: BusinessWorkspace[] = gyms.slice(
        0,
        GYM_WORKSPACE_PAGE_SIZE,
      );
      const identity = await currentActorProjection(transaction, actor);
      if (after === null) {
        const access = identity.coachAccess.status;
        if (access === "approved" || access === "demo") {
          workspaces.unshift({
            kind: "coach",
            id: actor.profileId,
            name: identity.coachDisplayName ?? identity.displayName,
            role: "owner",
          });
        }
      }
      return {
        page: {
          workspaces,
          nextAfter:
            gyms.length > GYM_WORKSPACE_PAGE_SIZE
              ? gyms[GYM_WORKSPACE_PAGE_SIZE - 1].id
              : null,
        },
        actorIdentity: [
          identity.profileSlug,
          identity.runSlug,
          identity.role,
        ].join(":"),
      };
    },
    { isolationLevel: "repeatable read" },
  );
}

export async function businessWorkspaces(
  after: string | null,
): Promise<WorkspaceRead<BusinessWorkspacePage>> {
  const result = await businessWorkspaceDirectory(after);
  if (result.status === "authorized")
    return { status: "ready", value: result.value.page };
  return {
    status: result.status === "preview" ? "unavailable" : result.status,
  };
}

export async function assignedGymClasses(
  gymId: string,
): Promise<WorkspaceRead<AssignedGymClasses>> {
  const result = await assignedGymWorkspace(gymId);
  if (result.status === "authorized")
    return result.value
      ? { status: "ready", value: result.value.schedule }
      : { status: "forbidden" };
  return {
    status: result.status === "preview" ? "unavailable" : result.status,
  };
}

export async function assignedGymWorkspace(gymId: string) {
  if (!isCanonicalUuid(gymId)) return { status: "invalid" } as const;

  return withAuthorizedActor(
    async (transaction, actor) => {
      const schedule = await assignedGymClassesRecord(transaction, gymId);
      if (!schedule) return null;
      const identity = await currentActorProjection(transaction, actor);
      return {
        schedule,
        actorIdentity: [
          identity.profileSlug,
          identity.runSlug,
          identity.role,
        ].join(":"),
      };
    },
    { isolationLevel: "repeatable read" },
  );
}
