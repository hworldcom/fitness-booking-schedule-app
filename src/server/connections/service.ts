import "server-only";
import type { SchedulingAccessSnapshot } from "@/account/contracts";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import {
  isConnectionRole,
  validConnectionPageOptions,
  type ConnectionPageOptions,
  type ConnectionRole,
} from "@/domain/coach-athlete-connections";
import { withAuthorizedActor } from "@/server/authorization/service";
import { currentActorProjection } from "@/server/db/authorization/repository";
import {
  ConnectionConflictError,
  connectionPageRecord,
  decideConnectionRecord,
} from "@/server/db/connections/repository";

export type ConnectionResult<T> =
  | Readonly<{ status: "ready"; value: T }>
  | Readonly<{
      status:
        | "invalid"
        | "conflict"
        | "preview"
        | "signed-out"
        | "forbidden"
        | "unavailable";
    }>;
function validId(value: unknown): value is string {
  return typeof value === "string" && isCanonicalUuid(value);
}

async function connectionWork<T>(
  work: Parameters<typeof withAuthorizedActor<T>>[0],
): Promise<ConnectionResult<T>> {
  try {
    const result = await withAuthorizedActor(
      async (tx, actor) =>
        Object.freeze({
          status: "ready" as const,
          value: await work(tx, actor),
        }),
      { rethrow: (error) => error instanceof ConnectionConflictError },
    );
    return result.status === "authorized" ? result.value : result;
  } catch (error) {
    if (error instanceof ConnectionConflictError)
      return Object.freeze({ status: "conflict" as const });
    throw error;
  }
}
export function revokeCoachAthleteSchedulingAccess(id: string, scope: string) {
  if (!validId(id) || typeof scope !== "string" || !scope || scope.length > 180)
    return Promise.resolve({ status: "invalid" as const });
  return connectionWork((tx, actor) => {
    if (
      [actor.authUserId, actor.profileId, actor.runId, actor.runRole].join(
        ":",
      ) !== scope
    )
      throw new ConnectionConflictError();
    return decideConnectionRecord(tx, id, "disconnect");
  });
}
export function currentSchedulingAccess(
  role: ConnectionRole,
  options: ConnectionPageOptions,
): Promise<ConnectionResult<SchedulingAccessSnapshot>> {
  if (!isConnectionRole(role) || !validConnectionPageOptions(options))
    return Promise.resolve({ status: "invalid" as const });
  return connectionWork(async (tx, actor) => {
    const owner = await currentActorProjection(tx, actor);
    const page = await connectionPageRecord(tx, role, "accepted", options);
    return {
      owner: [
        actor.authUserId,
        owner.profileSlug,
        owner.runSlug,
        owner.role,
      ].join(":"),
      scope: [
        actor.authUserId,
        actor.profileId,
        actor.runId,
        actor.runRole,
      ].join(":"),
      items: page.items.map((item) => ({
        id: item.id,
        name:
          role === "coach" ? item.athleteDisplayName : item.coachDisplayName,
        canRevoke: item.canDisconnect,
      })),
      nextCursor: page.nextCursor,
    };
  });
}
