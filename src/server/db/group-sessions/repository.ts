import "server-only";
import { sql } from "drizzle-orm";
import {
  parseGroupSeriesDates,
  parseGroupSessionResult,
  type GroupSessionCommand,
  type GroupResultMap,
  type PublicGroupQuery,
} from "@/domain/group-sessions";
import type { ActorDatabaseTransaction } from "../authorization/repository";
import { withDatabaseConnection, type DatabaseConnection } from "../client";

export class GroupSessionConflictError extends Error {
  constructor(options?: ErrorOptions) {
    super("The group session changed or is unavailable.", options);
  }
}
function translateConflict(error: unknown): never {
  let current = error;
  for (let depth = 0; depth < 8; depth++) {
    if (!current || typeof current !== "object") break;
    const e = current as { code?: string; cause?: unknown; message?: string };
    if (
      e.code === "40001" &&
      e.message === "coach schedule changed; retry operation"
    )
      throw new GroupSessionConflictError({ cause: error });
    if (
      [
        "P0001",
        "23505",
        "23514",
        "23503",
        "23502",
        "22P02",
        "22003",
        "22007",
        "22008",
      ].includes(e.code ?? "")
    )
      throw new GroupSessionConflictError();
    current = e.cause;
  }
  throw error;
}
export async function groupSessionCommandRecord<C extends GroupSessionCommand>(
  tx: ActorDatabaseTransaction,
  command: C,
): Promise<GroupResultMap[C["action"]]> {
  try {
    const rows = await tx.execute<{ result: unknown }>(
      command.action === "publish"
        ? sql`select app.publish_group_session(${command.args.id}::uuid,${command.args.expectedRevision}::integer) result`
        : sql`select app.group_session_command(${command.action}::text,${JSON.stringify(command.args)}::jsonb) result`,
    );
    if (rows.length !== 1) throw new GroupSessionConflictError();
    return parseGroupSessionResult<C["action"]>(command.action, rows[0].result);
  } catch (error) {
    return translateConflict(error);
  }
}
export async function groupSessionCreationCapabilities(
  tx: ActorDatabaseTransaction,
) {
  const [capability] = await tx.execute<{
    recurring: boolean;
    community: boolean;
    eventTerms: boolean;
  }>(
    sql`select to_regclass('app.coach_group_series') is not null as recurring,
      to_regprocedure('app.grouped_public_group_sessions(jsonb)') is not null
      and to_regprocedure('app.viewer_can_access_coach_community(uuid,uuid)') is not null as community,
      exists (select 1 from pg_catalog.pg_attribute
        where attrelid = to_regclass('app.coach_group_sessions')
          and attname = 'is_donation' and not attisdropped) as "eventTerms"`,
  );
  return capability;
}

// The website request is internal. It cannot be selected by directory query parameters.
export type PublicGroupRead =
  PublicGroupQuery | { action: "website"; slug: string };

export async function publicGroupSessionRecord(
  request: PublicGroupRead,
  transaction?: ActorDatabaseTransaction,
) {
  const query: PublicGroupQuery =
    request.action === "website" ? { action: "list", args: {} } : request;
  async function read(db: Pick<DatabaseConnection["db"], "execute">) {
    const [capability] =
      query.action === "list"
        ? await db.execute<{ grouped: boolean; scoped: boolean }>(
            sql`select to_regprocedure('app.grouped_public_group_sessions(jsonb)') is not null as grouped,
              to_regprocedure('app.public_coach_events(text)') is not null as scoped`,
          )
        : [];
    // Only confirmed absence permits the older bounded directory scan.
    if (request.action === "website" && typeof capability?.scoped !== "boolean")
      throw new GroupSessionConflictError();
    if (query.action === "list" && query.args.week && !capability?.grouped)
      throw new GroupSessionConflictError();
    const rows = await db.execute<{ result: unknown }>(
      request.action === "website" && capability?.scoped
        ? sql`select app.public_coach_events(${request.slug}::text) result`
        : capability?.grouped
          ? sql`select app.grouped_public_group_sessions(${JSON.stringify(query.args)}::jsonb) result`
          : sql`select app.public_group_sessions(${query.action}::text,${JSON.stringify(query.args)}::jsonb) result`,
    );
    if (rows.length !== 1) throw new GroupSessionConflictError();
    return query.action === "list"
      ? parseGroupSessionResult("public-list", rows[0].result)
      : parseGroupSessionResult("public-detail", rows[0].result);
  }
  return transaction
    ? read(transaction)
    : withDatabaseConnection(({ db }) => read(db));
}

export async function publicGroupSeriesDatesRecord(
  slug: string,
  transaction?: ActorDatabaseTransaction,
) {
  async function read(db: Pick<DatabaseConnection["db"], "execute">) {
    const [row] = await db.execute<{ dates: unknown }>(
      sql`select app.public_group_series_dates(${slug}) as dates`,
    );
    return parseGroupSeriesDates(row?.dates);
  }
  return transaction
    ? read(transaction)
    : withDatabaseConnection(({ db }) => read(db));
}
