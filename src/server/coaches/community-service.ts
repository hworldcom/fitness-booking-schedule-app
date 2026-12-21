import "server-only";

import { createHash, randomUUID } from "node:crypto";
import {
  COMMUNITY_COACH_SLUG,
  parseJoinedCommunityPage,
  parseCommunityMemberPage,
  parseCommunityRequestPage,
  type CommunityDecision,
  type CoachCommunityMembership,
  type MembershipCommand,
} from "@/domain/coach-community";
import {
  communityDirectoryRecord,
  currentCoachCommunityMembershipRecord,
  decideCommunityRequestRecord,
  publicCommunityMemberCountRecord,
} from "@/server/db/coaches/community-repository";
import {
  authorizedActorScope,
  type AuthorizedActor,
} from "@/server/authorization/contracts";
import { withAuthorizedActor } from "@/server/authorization/service";
import { currentActorProjection } from "@/server/db/authorization/repository";

export async function publicCommunityMemberCount(slug: string) {
  try {
    return await publicCommunityMemberCountRecord(slug);
  } catch {
    // The total is optional on older databases and when the read is unavailable.
    return null;
  }
}

function communityScope(slug: string, actor: AuthorizedActor) {
  return createHash("sha256")
    .update(`coach-community:${slug}:${authorizedActorScope(actor)}`)
    .digest("hex");
}

export async function coachCommunityMembership(
  slug: string,
  command?: MembershipCommand,
): Promise<CoachCommunityMembership> {
  if (!COMMUNITY_COACH_SLUG.test(slug)) return { status: "unavailable" };
  const authorized = await withAuthorizedActor<CoachCommunityMembership>(
    async (tx, actor) => {
      const scope = communityScope(slug, actor);
      if (command && command.scope !== scope) return { status: "forbidden" };
      const value = await currentCoachCommunityMembershipRecord(
        tx,
        slug,
        command,
      );
      if (typeof value !== "object" || !value || Array.isArray(value))
        return { status: "unavailable" };
      const result = value as {
        status?: unknown;
        revision?: unknown;
        member?: unknown;
        requestStatus?: unknown;
        following?: unknown;
        followRevision?: unknown;
      };
      if (result.status === "owner" || result.status === "conflict")
        return { status: result.status };
      if (
        result.status !== "ready" ||
        !Number.isSafeInteger(result.revision) ||
        typeof result.revision !== "number" ||
        result.revision < 0 ||
        typeof result.member !== "boolean" ||
        (result.requestStatus !== null &&
          result.requestStatus !== "pending" &&
          result.requestStatus !== "declined") ||
        typeof result.following !== "boolean" ||
        typeof result.followRevision !== "number" ||
        !Number.isSafeInteger(result.followRevision) ||
        result.followRevision < 0
      )
        return { status: "unavailable" };
      return {
        status: "ready",
        revision: result.revision,
        member: result.member,
        requestStatus: result.requestStatus,
        following: result.following,
        followRevision: result.followRevision,
        followOperationId: randomUUID(),
        scope,
        operationId: randomUUID(),
      };
    },
  );
  return authorized.status === "authorized" ? authorized.value : authorized;
}

export async function joinedCommunities(
  after: string | null,
  view: "joined" | "following" = "joined",
) {
  const result = await withAuthorizedActor(async (tx, actor) => {
    const page = parseJoinedCommunityPage(
      await communityDirectoryRecord(tx, view, after),
    );
    const owner = await currentActorProjection(tx, actor);
    return {
      status: "ready" as const,
      subject: actor.authUserId,
      actorIdentity: [owner.profileSlug, owner.runSlug, owner.role].join(":"),
      page: {
        ...page,
        items: page.items.map((item) => ({
          ...item,
          membership: {
            status: "ready" as const,
            member: view === "joined",
            revision: view === "joined" ? item.revision : 0,
            requestStatus: null,
            following: view === "following",
            followRevision: view === "following" ? item.revision : 0,
            followOperationId: randomUUID(),
            scope: communityScope(item.slug, actor),
            operationId: randomUUID(),
          },
        })),
      },
    };
  });
  return result.status === "authorized" ? result.value : result;
}

export async function ownedCommunityMembers(
  expectedScope: string,
  after: string | null,
  requestsAfter: string | null,
) {
  const result = await withAuthorizedActor(async (tx, actor) => {
    if (authorizedActorScope(actor) !== expectedScope)
      return { status: "forbidden" as const };
    const requestPage = parseCommunityRequestPage(
      await communityDirectoryRecord(tx, "requests", requestsAfter),
    );
    return {
      status: "ready" as const,
      page: parseCommunityMemberPage(
        await communityDirectoryRecord(tx, "members", after),
      ),
      requests: {
        ...requestPage,
        items: requestPage.items.map((item) => ({
          ...item,
          operationId: randomUUID(),
        })),
      },
      decisionScope: communityScope("review-requests", actor),
    };
  });
  return result.status === "authorized" ? result.value : result;
}

export async function decideCommunityRequest(command: CommunityDecision) {
  const result = await withAuthorizedActor(async (tx, actor) => {
    if (command.scope !== communityScope("review-requests", actor))
      return "forbidden" as const;
    const value = await decideCommunityRequestRecord(tx, command);
    const status = (value as { status?: unknown } | null)?.status;
    return status === "saved" || status === "conflict" || status === "forbidden"
      ? status
      : ("unavailable" as const);
  });
  return result.status === "authorized" ? result.value : result.status;
}
