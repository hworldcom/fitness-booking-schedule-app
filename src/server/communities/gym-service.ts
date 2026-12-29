import "server-only";
import {
  isGymPublicSlug,
  type GymApplicationInput,
} from "@/domain/gym-community";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import { withAuthorizedActor } from "@/server/authorization/service";
import { authorizedActorScope } from "@/server/authorization/contracts";
import {
  ownedGymApplicationRecord,
  publicGymBySlugRecord,
  publicGymRecords,
  saveGymApplicationRecord,
  setGymPublicationRecord,
} from "@/server/db/communities/gym-repository";
import {
  ActorContextRejectedError,
  currentActorProjection,
  type ActorDatabaseTransaction,
} from "@/server/db/authorization/repository";

export async function ownedGymApplication() {
  return withAuthorizedActor(async (tx, actor) => {
    const application = await ownedGymApplicationRecord(tx);
    const identity = await currentActorProjection(tx, actor);
    return {
      application,
      actorIdentity: [
        identity.profileSlug,
        identity.runSlug,
        identity.role,
      ].join(":"),
      scope: authorizedActorScope(actor),
    };
  });
}

function isRevisionConflict(error: unknown) {
  let cause = error;
  for (
    let depth = 0;
    depth < 6 && cause && typeof cause === "object";
    depth++
  ) {
    if ("code" in cause && cause.code === "40001") return true;
    cause = "cause" in cause ? cause.cause : null;
  }
  return false;
}

async function mutateGym(
  scope: string,
  work: (
    tx: ActorDatabaseTransaction,
  ) => ReturnType<typeof saveGymApplicationRecord>,
) {
  try {
    return await withAuthorizedActor(
      (tx, actor) => {
        if (authorizedActorScope(actor) !== scope)
          throw new ActorContextRejectedError();
        return work(tx);
      },
      { rethrow: isRevisionConflict },
    );
  } catch (error) {
    if (isRevisionConflict(error)) return { status: "conflict" as const };
    throw error;
  }
}

export function saveGymApplication(scope: string, input: GymApplicationInput) {
  return mutateGym(scope, (tx) => saveGymApplicationRecord(tx, input));
}

export function setGymPublication(
  scope: string,
  revision: number,
  published: boolean,
) {
  return mutateGym(scope, (tx) =>
    setGymPublicationRecord(tx, revision, published),
  );
}

export async function publicGymCommunity(id: string) {
  try {
    const gym = isCanonicalUuid(id)
      ? (await publicGymRecords(id, null, 1))[0]
      : isGymPublicSlug(id)
        ? await publicGymBySlugRecord(id)
        : null;
    return gym
      ? { status: "ready" as const, gym }
      : { status: "not-found" as const };
  } catch {
    return { status: "unavailable" as const };
  }
}

export async function publicGymDirectory() {
  const gyms = [];
  let after: string | null = null;
  try {
    for (let page = 0; page < 5; page++) {
      const batch = await publicGymRecords(null, after, 101);
      if (batch.length <= 100)
        return { gyms: [...gyms, ...batch], unavailable: false };
      gyms.push(...batch.slice(0, 100));
      after = batch[99].id;
    }
  } catch {
    return { gyms, unavailable: true };
  }
  return { gyms, unavailable: true };
}
