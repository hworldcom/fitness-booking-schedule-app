import "server-only";

import { and, eq, sql } from "drizzle-orm";
import type {
  CoachAccessProjection,
  CoachApplicationStatus,
} from "@/domain/coaches";
import {
  isOwnedProfileImageStoragePath,
  type CoachPortraitReference,
} from "@/profile-images/contracts";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import { usingDatabaseConnection, type DatabaseConnection } from "../client";
import {
  coachApplications,
  coachProfiles,
  demoRunParticipants,
  demoRuns,
  profiles,
} from "../schema";

export type ActorDatabaseTransaction = Parameters<
  Parameters<DatabaseConnection["db"]["transaction"]>[0]
>[0];

export type ActorProjection = Readonly<{
  profileSlug: string;
  displayName: string;
  avatarStoragePath: string | null;
  avatarUpdatedAt: string | null;
  coachDisplayName: string | null;
  coachPortrait: CoachPortraitReference | null;
  coachAccess: CoachAccessProjection;
  runSlug: string;
  runName: string;
  role: "member" | "operator";
}>;

export class ActorContextRejectedError extends Error {
  constructor() {
    super("The verified actor is no longer authorized.");
    this.name = "ActorContextRejectedError";
  }
}

function isActorRole(value: string): value is "member" | "operator" {
  return value === "member" || value === "operator";
}

function isCoachApplicationStatus(
  value: string | null,
): value is CoachApplicationStatus {
  return (
    value === "pending" ||
    value === "approved" ||
    value === "rejected" ||
    value === "suspended"
  );
}

function isoTimestamp(value: string | Date | null) {
  return value ? new Date(value).toISOString() : null;
}

// Only these known, aborted trigger conflicts are safe to retry. Do not
// retry unknown outcomes, ordinary product conflicts or arbitrary callback errors.
function isRetryableSchedulingContention(error: unknown) {
  let current = error;
  for (let depth = 0; depth < 8; depth++) {
    if (!current || typeof current !== "object") return false;
    const value = current as {
      code?: string;
      message?: string;
      cause?: unknown;
    };
    if (
      value.code === "40001" &&
      (value.message?.startsWith("message pair changed;") ||
        value.message === "coach schedule changed; retry operation")
    )
      return true;
    current = value.cause;
  }
  return false;
}
export async function withActorDatabaseContext<T>(
  actor: AuthorizedActor,
  work: (transaction: ActorDatabaseTransaction) => Promise<T>,
  connection?: DatabaseConnection,
  isolationLevel?: "repeatable read",
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await usingDatabaseConnection(
        ({ db }) =>
          db.transaction(async (transaction) => {
            await transaction.execute(sql`
        select
          set_config('app.current_auth_user_id', ${actor.authUserId}, true),
          set_config('app.current_profile_id', ${actor.profileId}, true),
          set_config('app.current_run_id', ${actor.runId}, true),
          set_config('app.current_run_role', ${actor.runRole}, true)
      `);

            const validation = await transaction.execute<{
              is_valid: boolean;
            }>(sql`
        select app.authorized_actor_context_valid(
          ${actor.profileId}::uuid,
          ${actor.runId}::uuid,
          ${actor.runRole}::text
        ) as is_valid
      `);
            if (validation[0]?.is_valid !== true) {
              throw new ActorContextRejectedError();
            }

            return work(transaction);
          }, isolationLevel ? { isolationLevel } : undefined),
        connection,
      );
    } catch (error) {
      if (attempt >= 3 || !isRetryableSchedulingContention(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10 * 2 ** attempt));
    }
  }
}

export async function currentActorProjection(
  transaction: ActorDatabaseTransaction,
  actor: AuthorizedActor,
): Promise<ActorProjection> {
  const rows = await transaction
    .select({
      profileSlug: profiles.slug,
      displayName: profiles.displayName,
      avatarStoragePath: profiles.avatarStoragePath,
      avatarUpdatedAt: profiles.avatarUpdatedAt,
      coachDisplayName: coachProfiles.displayName,
      coachPublicSlug: coachProfiles.publicSlug,
      coachPortraitSource: coachProfiles.portraitSource,
      coachPortraitPath: coachProfiles.portraitPath,
      coachPortraitUpdatedAt: coachProfiles.portraitUpdatedAt,
      coachIsDemo: coachProfiles.isDemo,
      coachApplicationStatus: coachApplications.status,
      coachApplicationSubmittedAt: coachApplications.submittedAt,
      coachApplicationDecisionReason: coachApplications.decisionReason,
      coachApplicationPolicy: coachApplications.verificationPolicyVersion,
      runSlug: demoRuns.slug,
      runName: demoRuns.name,
      role: demoRunParticipants.role,
    })
    .from(profiles)
    .innerJoin(
      demoRunParticipants,
      and(
        eq(demoRunParticipants.profileId, profiles.id),
        eq(demoRunParticipants.runId, actor.runId),
      ),
    )
    .innerJoin(demoRuns, eq(demoRuns.id, demoRunParticipants.runId))
    .leftJoin(
      coachProfiles,
      and(
        eq(coachProfiles.profileId, profiles.id),
        eq(coachProfiles.runId, actor.runId),
      ),
    )
    .leftJoin(coachApplications, eq(coachApplications.profileId, profiles.id))
    .where(and(eq(profiles.id, actor.profileId), eq(demoRuns.id, actor.runId)));

  const row = rows[0];
  if (rows.length !== 1 || !row || !isActorRole(row.role)) {
    throw new ActorContextRejectedError();
  }
  if (
    row.coachApplicationStatus !== null &&
    !isCoachApplicationStatus(row.coachApplicationStatus)
  ) {
    throw new ActorContextRejectedError();
  }
  const coachAccess: CoachAccessProjection = Object.freeze(
    row.coachIsDemo === true
      ? {
          status: "demo",
          submittedAt: null,
          decisionReason: null,
          verificationPolicyVersion: null,
        }
      : {
          status: row.coachApplicationStatus ?? "not-applied",
          submittedAt: isoTimestamp(row.coachApplicationSubmittedAt),
          decisionReason: row.coachApplicationDecisionReason,
          verificationPolicyVersion: row.coachApplicationPolicy,
        },
  );
  const hasCoachPortrait =
    row.coachPortraitSource !== null ||
    row.coachPortraitPath !== null ||
    row.coachPortraitUpdatedAt !== null;
  let coachPortrait: CoachPortraitReference | null = null;
  if (hasCoachPortrait) {
    if (
      (row.coachPortraitSource !== "fixture" &&
        row.coachPortraitSource !== "storage" &&
        row.coachPortraitSource !== "account") ||
      (row.coachPortraitSource === "account" &&
        row.coachPortraitPath !== actor.profileId) ||
      row.coachPortraitPath === null ||
      row.coachPortraitUpdatedAt === null ||
      row.coachPublicSlug === null ||
      (row.coachPortraitSource === "fixture" &&
        row.coachPortraitPath !==
          `/images/coaches/${row.coachPublicSlug}.webp`) ||
      (row.coachPortraitSource === "storage" &&
        !isOwnedProfileImageStoragePath(row.coachPortraitPath, actor.profileId))
    ) {
      throw new ActorContextRejectedError();
    }
    coachPortrait = Object.freeze({
      source: row.coachPortraitSource,
      path: row.coachPortraitPath,
      updatedAt: isoTimestamp(row.coachPortraitUpdatedAt)!,
    });
  }
  return Object.freeze({
    profileSlug: row.profileSlug,
    displayName: row.displayName,
    avatarStoragePath: row.avatarStoragePath,
    avatarUpdatedAt: isoTimestamp(row.avatarUpdatedAt),
    coachDisplayName: row.coachDisplayName,
    coachPortrait,
    coachAccess,
    runSlug: row.runSlug,
    runName: row.runName,
    role: row.role,
  });
}
