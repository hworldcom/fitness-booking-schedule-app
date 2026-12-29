import "server-only";
import { isCoachPublicSlug } from "@/domain/coaches";
import {
  type GroupCursor,
  parseGroupSessionCommand,
  parsePublicGroupQuery,
} from "@/domain/group-sessions";
import { authorizedActorScope } from "@/server/authorization/contracts";
import { withAuthorizedActor } from "@/server/authorization/service";
import {
  type PublicGroupRead,
  groupSessionCommandRecord,
  publicGroupSeriesDatesRecord,
  publicGroupSessionRecord,
  GroupSessionConflictError,
} from "@/server/db/group-sessions/repository";

export async function currentGroupSessionCommand(input: unknown) {
  const command = parseGroupSessionCommand(input);
  if (!command) return { status: "invalid" as const };
  try {
    const result = await withAuthorizedActor(
      (tx) => groupSessionCommandRecord(tx, command),
      { rethrow: (error) => error instanceof GroupSessionConflictError },
    );
    return result.status === "authorized"
      ? { status: "ready" as const, value: result.value }
      : { status: result.status };
  } catch (error) {
    if (error instanceof GroupSessionConflictError)
      return { status: "conflict" as const };
    throw error;
  }
}
export async function publicGroupSessions(
  input: unknown,
  includeCommunity = false,
) {
  const query = parsePublicGroupQuery(input);
  if (!query) return { status: "invalid" as const };
  try {
    if (includeCommunity) {
      const result = await withAuthorizedActor((tx) =>
        publicGroupSessionRecord(query, tx),
      );
      if (result.status === "authorized")
        return { status: "ready" as const, value: result.value };
    }
    return {
      status: "ready" as const,
      value: await publicGroupSessionRecord(query),
    };
  } catch {
    return { status: "unavailable" as const };
  }
}

// Older databases paginate the directory. All pages must describe the same audience.
export function createCoachEventReader(
  slug: string,
  { authorize, read } = {
    authorize: withAuthorizedActor,
    read: publicGroupSessionRecord,
  },
) {
  let audience: string | undefined;
  return async (after: GroupCursor | null) => {
    if (!isCoachPublicSlug(slug)) return null;
    const query: PublicGroupRead = after
      ? { action: "list", args: { after } }
      : { action: "website", slug };
    const result = await authorize(
      async (tx, actor) => {
        const scope = authorizedActorScope(actor);
        if (audience !== undefined && audience !== scope) return null;
        audience = scope;
        return read(query, tx);
      },
      { rethrow: () => true },
    );
    if (result.status === "unavailable") return null;
    if (result.status !== "authorized") {
      if (audience !== undefined && audience !== "guest") return null;
      audience = "guest";
    }
    const page =
      result.status === "authorized" ? result.value : await read(query);
    return page && "items" in page ? page : null;
  };
}

export async function publicGroupSeriesDates(slug: string, community: boolean) {
  try {
    if (community) {
      const read = await withAuthorizedActor((tx) =>
        publicGroupSeriesDatesRecord(slug, tx),
      );
      if (read.status !== "authorized")
        return { status: "unavailable" as const };
      return { status: "ready" as const, dates: read.value };
    }
    return {
      status: "ready" as const,
      dates: await publicGroupSeriesDatesRecord(slug),
    };
  } catch {
    return { status: "unavailable" as const };
  }
}
