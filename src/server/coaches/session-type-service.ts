import "server-only";
import { coachRedirectHref } from "@/domain/coach-public-url";
import {
  parseSessionTypeCommand,
  type SessionTypeResult,
} from "@/domain/session-types";
import { withAuthorizedActor } from "@/server/authorization/service";
import {
  currentActorProjection,
  withActorDatabaseContext,
} from "@/server/db/authorization/repository";
import { currentOwnedCoachProfileRecord } from "@/server/db/coaches/repository";
import { publicSessionCatalogRecord } from "@/server/db/coaches/public-session-catalog-repository";
import { confirmedPublicBookingSitePath } from "./service";
import {
  mutateSessionType,
  ownedSessionTypes,
  ownedSessionTypeLocations,
  privateSessionSettingsEnabled,
  SessionTypeError,
} from "@/server/db/coaches/session-type-repository";
export async function coachSessionTypes(
  input?: unknown,
  confirmPublication = false,
): Promise<SessionTypeResult> {
  const command =
    input === undefined ? undefined : parseSessionTypeCommand(input);
  if (command === null) return { status: "invalid" };
  try {
    const result = await withAuthorizedActor(
      async (tx, actor) => {
        const owner = await currentActorProjection(tx, actor);
        if (
          !["pending", "approved", "rejected", "demo"].includes(
            owner.coachAccess.status,
          )
        )
          return { status: "forbidden" as const };
        const settingsEnabled = await privateSessionSettingsEnabled(tx);
        if (command?.privateSettings && !settingsEnabled)
          return { status: "invalid" as const };
        if (command) await mutateSessionType(tx, command);
        return {
          status: command ? ("saved" as const) : ("ready" as const),
          types: await ownedSessionTypes(tx, actor),
          locations: await ownedSessionTypeLocations(tx, actor),
          privateSettingsEnabled: settingsEnabled,
        };
      },
      { rethrow: (error) => error instanceof SessionTypeError },
    );
    if (result.status !== "authorized")
      return {
        status: result.status === "preview" ? "forbidden" : result.status,
      };
    const saved = result.value;
    if (
      saved.status === "saved" &&
      command?.action === "save" &&
      (command.expectedRevision === -1 || confirmPublication) &&
      command.format === "private" &&
      command.bookable
    ) {
      try {
        const coach = await withActorDatabaseContext(result.actor, (tx) =>
          currentOwnedCoachProfileRecord(tx, result.actor),
        );
        if (coach) {
          const [path, catalog] = await Promise.all([
            confirmedPublicBookingSitePath(coach.slug, result.actor.profileId),
            publicSessionCatalogRecord(coach.slug),
          ]);
          if (
            path &&
            catalog?.enabled &&
            catalog.types.some(
              (type) =>
                type.id === command.id &&
                type.format === "private" &&
                type.bookable &&
                !type.archived,
            )
          )
            return {
              ...saved,
              publishedListingHref: coachRedirectHref(path, {
                session: command.id,
              }),
            };
        }
      } catch {
        // The save has already committed. Keep its confirmation if the public read fails.
      }
    }
    return saved;
  } catch (error) {
    if (error instanceof SessionTypeError) return { status: error.status };
    return { status: "unavailable" };
  }
}
