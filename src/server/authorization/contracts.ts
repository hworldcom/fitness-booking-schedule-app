import "server-only";

import type { ActorRole } from "@/auth/actor-contracts";

export type AuthorizedActor = Readonly<{
  authUserId: string;
  profileId: string;
  runId: string;
  runRole: ActorRole;
}>;

export function authorizedActorScope(actor: AuthorizedActor) {
  return [actor.authUserId, actor.profileId, actor.runId, actor.runRole].join(":");
}
