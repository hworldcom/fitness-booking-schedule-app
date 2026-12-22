import "server-only";
import type { FirstSessionProgress } from "@/domain/coach-workspace";
import { authorizedActorScope } from "@/server/authorization/contracts";
import { withAuthorizedActor } from "@/server/authorization/service";
import { currentActorProjection } from "@/server/db/authorization/repository";
import { ownedSessionTypes } from "@/server/db/coaches/session-type-repository";
import { groupSessionCommandRecord } from "@/server/db/group-sessions/repository";

export async function currentCoachFirstSessionProgress(
  expectedScope: string,
): Promise<FirstSessionProgress> {
  const result = await withAuthorizedActor<FirstSessionProgress>(
    async (tx, actor) => {
      if (authorizedActorScope(actor) !== expectedScope) return "unavailable";
      const owner = await currentActorProjection(tx, actor);
      if (!["approved", "demo"].includes(owner.coachAccess.status))
        return "unavailable";

      const types = await ownedSessionTypes(tx, actor);
      // Automatic session types start at revision zero. An explicit save advances the revision.
      if (
        types.some(
          (type) =>
            type.format === "private" &&
            type.bookable &&
            !type.archived &&
            type.revision > 0,
        )
      ) {
        return "complete";
      }

      const sessions = await groupSessionCommandRecord(tx, {
        action: "owner-list",
        args: { after: null },
      });
      return sessions.items.length ? "complete" : "incomplete";
    },
  );
  return result.status === "authorized" ? result.value : "unavailable";
}
