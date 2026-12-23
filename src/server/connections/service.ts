import "server-only";
import type { SchedulingAccessSnapshot } from "@/account/contracts";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import {
  isConnectionDecision,
  isConnectionRole,
  isConnectionSection,
  validConnectionPageOptions,
  type ConnectionDecision,
  type ConnectionPageOptions,
  type ConnectionRole,
  type ConnectionSection,
} from "@/domain/coach-athlete-connections";
import { withAuthorizedActor } from "@/server/authorization/service";
import { currentActorProjection } from "@/server/db/authorization/repository";
import { isConnectionCountIdentity } from "@/domain/connection-request-count";
import { countIncomingConnectionPages } from "./pending-count";
import {
  bookingConnectionContextRecord,
  ConnectionConflictError,
  connectionHistoryRecord,
  connectionPageRecord,
  decideConnectionRecord,
  sendConnectionRecord,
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
export function currentBookingConnectionContext(bookingId: string) {
  if (!validId(bookingId))
    return Promise.resolve({ status: "invalid" as const });
  return connectionWork((tx) => bookingConnectionContextRecord(tx, bookingId));
}
export function sendCoachAthleteConnection(
  bookingId: string,
  operationId: string,
  previousId: string | null,
  expectedScope?: string,
) {
  if (
    !validId(bookingId) ||
    !validId(operationId) ||
    (previousId !== null && !validId(previousId))
  )
    return Promise.resolve({ status: "invalid" as const });
  return connectionWork((tx, actor) => {
    if (
      expectedScope !== undefined &&
      [actor.authUserId, actor.profileId, actor.runId, actor.runRole].join(
        ":",
      ) !== expectedScope
    )
      throw new ConnectionConflictError();
    return sendConnectionRecord(tx, bookingId, operationId, previousId);
  });
}
export function decideCoachAthleteConnection(
  id: string,
  action: ConnectionDecision,
  expectedScope?: string,
) {
  if (!validId(id) || !isConnectionDecision(action))
    return Promise.resolve({ status: "invalid" as const });
  return connectionWork((tx, actor) => {
    if (
      expectedScope !== undefined &&
      [actor.authUserId, actor.profileId, actor.runId, actor.runRole].join(
        ":",
      ) !== expectedScope
    )
      throw new ConnectionConflictError();
    return decideConnectionRecord(tx, id, action);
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
export function currentConnectionPage(
  role: ConnectionRole,
  section: ConnectionSection,
  options: ConnectionPageOptions = {},
) {
  if (
    !isConnectionRole(role) ||
    !isConnectionSection(section) ||
    !validConnectionPageOptions(options)
  )
    return Promise.resolve({ status: "invalid" as const });
  return connectionWork((tx) =>
    connectionPageRecord(tx, role, section, options),
  );
}
export function currentConnectionHistory(
  pairId: string,
  options: ConnectionPageOptions = {},
) {
  if (!validId(pairId) || !validConnectionPageOptions(options))
    return Promise.resolve({ status: "invalid" as const });
  return connectionWork((tx) => connectionHistoryRecord(tx, pairId, options));
}

export function currentConnectionPendingCount(
  role: unknown,
  expectedIdentity: unknown,
) {
  if (!isConnectionRole(role) || !isConnectionCountIdentity(expectedIdentity))
    return Promise.resolve({ status: "invalid" as const });
  return connectionWork(async (tx, actor) => {
    const owner = await currentActorProjection(tx, actor);
    const identity = [
      actor.authUserId,
      owner.profileSlug,
      owner.runSlug,
      owner.role,
    ].join(":");
    if (identity !== expectedIdentity) throw new ConnectionConflictError();
    return countIncomingConnectionPages((cursor) =>
      connectionPageRecord(tx, role, "incoming", { pageSize: 50, cursor }),
    );
  });
}
