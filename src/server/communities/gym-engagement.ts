import "server-only";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import type { GymChatTarget } from "@/domain/gym-chat";
import { validMessageBody } from "@/domain/private-messages";
import { authorizedActorScope } from "@/server/authorization/contracts";
import { withAuthorizedActor } from "@/server/authorization/service";
import { currentActorProjection } from "@/server/db/authorization/repository";

import {
  gymEngagement,
  type GymCommunityIntent,
  type WriteOutcome,
} from "@/server/db/communities/gym-engagement";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";

export type { GymCommunityIntent } from "@/server/db/communities/gym-engagement";

async function read<T>(
  load: (tx: ActorDatabaseTransaction) => Promise<T | null>,
  identify = false,
) {
  return withAuthorizedActor(async (tx, actor) => {
    const data = await load(tx);
    const identity =
      identify && data ? await currentActorProjection(tx, actor) : null;
    return {
      data,
      scope: authorizedActorScope(actor),
      actorIdentity: identity
        ? [identity.profileSlug, identity.runSlug, identity.role].join(":")
        : null,
    };
  });
}

async function write(
  save: (tx: ActorDatabaseTransaction) => Promise<WriteOutcome>,
  scope: string,
) {
  const result = await withAuthorizedActor(async (tx, actor) => {
    if (authorizedActorScope(actor) !== scope) return "actor-changed" as const;
    return save(tx);
  });
  return result.status === "authorized" ? result.value : result.status;
}

export function gymCommunityStatus(id: string) {
  return read((tx) => gymEngagement.status(tx, id));
}

export function gymCommunityRoster(id: string) {
  return read((tx) => gymEngagement.roster(tx, id));
}

export function myGymCommunities() {
  return read(gymEngagement.communities);
}

export function currentGymChats(target: GymChatTarget | null) {
  return read(
    async (tx) => ({
      contacts: await gymEngagement.chatContacts(tx),
      thread: target
        ? await gymEngagement.thread(tx, target.gymId, target.memberId)
        : null,
    }),
    true,
  );
}

export function changeGymCommunity({
  id,
  member,
  intent,
  revision,
  request,
  scope,
}: {
  id: string;
  member: string | null;
  intent: GymCommunityIntent;
  revision: number;
  request: string;
  scope: string;
}) {
  if (
    !isCanonicalUuid(id) ||
    !isCanonicalUuid(request) ||
    (member !== null && !isCanonicalUuid(member)) ||
    !Number.isInteger(revision) ||
    revision < 0 ||
    revision > 2147483645
  )
    return "invalid" as const;
  return write(
    (tx) => gymEngagement.change(tx, id, member, intent, revision, request),
    scope,
  );
}

export function sendGymMessage({
  id,
  member,
  body,
  request,
  scope,
}: {
  id: string;
  member: string | null;
  body: FormDataEntryValue | null;
  request: string;
  scope: string;
}) {
  if (
    !isCanonicalUuid(id) ||
    !isCanonicalUuid(request) ||
    (member !== null && !isCanonicalUuid(member)) ||
    typeof body !== "string" ||
    !validMessageBody(body)
  )
    return "invalid" as const;
  return write(
    (tx) => gymEngagement.send(tx, id, member, request, body),
    scope,
  );
}
