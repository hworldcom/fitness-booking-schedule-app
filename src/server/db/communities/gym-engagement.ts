import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";

export type GymMembership = "none" | "pending" | "approved" | "declined";
export type GymCommunityIntent =
  | "follow"
  | "unfollow"
  | "request"
  | "withdraw"
  | "leave"
  | "approve"
  | "decline";

type GymCommunityStatus = {
  owner: boolean;
  membership: GymMembership;
  following: boolean;
  revision: number;
};
type GymCommunityMember = {
  id: string;
  name: string;
  revision: number;
  membership: "pending" | "approved";
};
type GymCommunityLink = {
  id: string;
  name: string;
  location: string;
  following: boolean;
  membership: GymMembership;
};
type GymMessageContact = { id: string; name: string; lastAt: string };
type GymThread = {
  owner: boolean;
  name: string;
  messages: readonly {
    id: string;
    body: string;
    fromOwner: boolean;
    createdAt: string;
  }[];
};
export type WriteOutcome = "saved" | "conflict" | "unavailable";

async function value<T>(tx: ActorDatabaseTransaction, query: SQL) {
  const [row] = await tx.execute<{ value: T }>(query);
  return row.value;
}

export const gymEngagement = {
  status: (tx: ActorDatabaseTransaction, id: string) =>
    value<GymCommunityStatus | null>(
      tx,
      sql`select app.gym_community_state(${id}::uuid) value`,
    ),
  roster: (tx: ActorDatabaseTransaction, id: string) =>
    value<readonly GymCommunityMember[] | null>(
      tx,
      sql`select app.gym_community_roster(${id}::uuid) value`,
    ),
  communities: (tx: ActorDatabaseTransaction) =>
    value<readonly GymCommunityLink[] | null>(
      tx,
      sql`select app.current_gym_communities() value`,
    ),
  inbox: (tx: ActorDatabaseTransaction, id: string) =>
    value<readonly GymMessageContact[] | null>(
      tx,
      sql`select app.gym_message_inbox(${id}::uuid) value`,
    ),
  thread: (tx: ActorDatabaseTransaction, id: string, member: string | null) =>
    value<GymThread | null>(
      tx,
      sql`select app.gym_message_thread(${id}::uuid,${member}::uuid) value`,
    ),
  change: (
    tx: ActorDatabaseTransaction,
    id: string,
    member: string | null,
    intent: GymCommunityIntent,
    revision: number,
    request: string,
  ) =>
    value<WriteOutcome>(
      tx,
      sql`select app.change_gym_community(${id}::uuid,${member}::uuid,${intent},${revision}::integer,${request}::uuid) value`,
    ),
  send: (
    tx: ActorDatabaseTransaction,
    id: string,
    member: string | null,
    request: string,
    body: string,
  ) =>
    value<WriteOutcome>(
      tx,
      sql`select app.send_gym_message(${id}::uuid,${member}::uuid,${request}::uuid,${body}) value`,
    ),
};
