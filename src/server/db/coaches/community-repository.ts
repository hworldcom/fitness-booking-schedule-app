import "server-only";

import { sql } from "drizzle-orm";
import type {
  CommunityDecision,
  MembershipCommand,
} from "@/domain/coach-community";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import { withDatabaseConnection } from "@/server/db/client";

export async function publicCommunityMemberCountRecord(slug: string) {
  return withDatabaseConnection(async ({ db }) => {
    const [row] = await db.execute<{ total: string | null }>(sql`
      select app.public_coach_community_member_count(${slug}::text)::text as total
    `);
    if (!row?.total || !/^\d+$/.test(row.total)) return null;
    const total = Number(row.total);
    return Number.isSafeInteger(total) ? total : null;
  });
}

export async function currentCoachCommunityMembershipRecord(
  tx: ActorDatabaseTransaction,
  slug: string,
  command?: MembershipCommand,
) {
  const rows = await tx.execute<{ membership: unknown }>(sql`
    select app.current_coach_community_membership(
      ${slug}::text, ${command?.intent ?? "status"}::text,
      ${command?.revision ?? null}::integer, ${command?.operationId ?? null}::uuid
    ) as membership
  `);
  if (rows.length !== 1) throw new Error("Community membership unavailable.");
  return rows[0].membership;
}

export async function communityDirectoryRecord(
  tx: ActorDatabaseTransaction,
  view: "joined" | "members" | "following" | "requests",
  after: string | null,
) {
  const query = {
    joined: sql`select app.current_joined_communities(${after}::uuid) as page`,
    members: sql`select app.current_owned_community_members(${after}::uuid) as page`,
    following: sql`select app.current_followed_communities(${after}::uuid) as page`,
    requests: sql`select app.current_owned_community_requests(${after}::uuid) as page`,
  }[view];
  const rows = await tx.execute<{ page: unknown }>(query);
  if (rows.length !== 1) throw new Error("Community directory unavailable.");
  return rows[0].page;
}

export async function decideCommunityRequestRecord(
  tx: ActorDatabaseTransaction,
  command: CommunityDecision,
) {
  const rows = await tx.execute<{ result: unknown }>(sql`
    select app.decide_community_request(
      ${command.memberId}::uuid, ${command.intent}::text,
      ${command.revision}::integer, ${command.operationId}::uuid
    ) as result
  `);
  if (rows.length !== 1) throw new Error("Community request unavailable.");
  return rows[0].result;
}
