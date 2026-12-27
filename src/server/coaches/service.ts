import "server-only";
import { createHash } from "node:crypto";
import {
  bookingSiteLocationKey,
  type BookingSiteLocationSelection,
} from "@/domain/booking-site-locations";
import {
  publicCoachPathsRecord,
  publicCoachHandleRecord,
} from "@/server/db/coaches/public-url-repository";

import type {
  CoachAvailabilityInput,
  CoachAvailabilityRuleInput,
  CoachAvailabilityWorkspaceState,
  CoachDirectoryState,
  CoachDirectoryFilters,
  CoachEditorState,
  CoachProfileInput,
  CoachProjection,
  CoachTrainingLocationInput,
  PublicCoachProfileState,
} from "@/domain/coaches";
import {
  isCoachPublicSlug,
  isCoachTrainingLocationId,
  coachDirectoryDisciplines,
  filterCoachDirectoryDisciplines,
} from "@/domain/coaches";
import { withAuthorizedActor } from "@/server/authorization/service";
import { authorizedActorScope } from "@/server/authorization/contracts";
import {
  currentActorProjection,
  type ActorDatabaseTransaction,
} from "@/server/db/authorization/repository";
import {
  CoachAvailabilityConflictError,
  createOwnedCoachAvailabilityRecord,
  createOwnedCoachAvailabilityRuleRecord,
  currentOwnedCoachAvailabilityRecords,
  currentOwnedCoachAvailabilityRuleRecords,
  publicCoachAvailabilitySnapshot,
  removeOwnedCoachAvailabilityRuleRecord,
  replaceOwnedCoachAvailabilityRuleRecords,
  updateOwnedCoachAvailabilityRecord,
  withdrawOwnedCoachAvailabilityRecord,
} from "@/server/db/coaches/availability-repository";
import {
  activeCoachGymOptions,
  CoachTrainingLocationConflictError,
  createOwnedCoachTrainingLocationRecord,
  currentOwnedCoachProfileRecord,
  deactivateOwnedCoachTrainingLocationRecord,
  publicCoachDirectoryRecords,
  publicCoachProfileRecord,
  setOwnedCoachPrimaryLocationRecord,
  updateOwnedCoachTrainingLocationRecord,
  upsertOwnedCoachProfileRecord,
} from "@/server/db/coaches/repository";
import { submitOwnedCoachApplicationRecord } from "@/server/db/coaches/application-repository";
import type { CoachApplicationContactDetails } from "@/domain/coach-application-contact";
import {
  CoachApplicationContactConflictError,
  currentOwnedCoachApplicationContact,
  saveOwnedCoachApplicationContact,
} from "@/server/db/coaches/application-contact-repository";
import { publicCoachWebsiteCards } from "@/server/db/coaches/website-repository";
import { publicCoachWebsite } from "./website-service";
import { directoryAreaLabel } from "./directory-area";
import { directoryGroupCoachSlugs } from "./directory-groups";
import { publicGroupSessions } from "@/server/group-sessions/service";
import { parseGroupSessionResult } from "@/domain/group-sessions";
import { coachProfileHref } from "@/domain/coach-public-url";

function canPrepareCoachProfile(status: string) {
  return (
    status === "pending" ||
    status === "approved" ||
    status === "rejected" ||
    status === "demo"
  );
}

function canOperateCoachSchedule(status: string) {
  return status === "approved" || status === "demo";
}

export async function publicCoachDirectory(
  filters: CoachDirectoryFilters,
): Promise<CoachDirectoryState> {
  try {
    const selected = coachDirectoryDisciplines(filters);
    const entries = filterCoachDirectoryDisciplines(
      await publicCoachDirectoryRecords(
        selected.length > 1 ? { ...filters, discipline: null } : filters,
      ),
      filters,
    );
    const slugs = entries.map((entry) => entry.coach.slug);
    const [paths, websites, groupCoaches] = await Promise.all([
      publicCoachPathsRecord(slugs),
      publicCoachWebsiteCards(entries.map((entry) => entry.coach.profileId)),
      filters.sessionFormat === "group"
        ? directoryGroupCoachSlugs(async (after) => {
            const result = await publicGroupSessions({
              action: "list",
              args: { after },
            });
            return result.status === "ready"
              ? parseGroupSessionResult("public-list", result.value)
              : null;
          })
        : Promise.resolve(undefined),
    ]);
    if (groupCoaches === null)
      throw new Error("Public group discovery unavailable.");
    return Object.freeze({
      status: "ready",
      entries: Object.freeze(
        entries.flatMap((entry) => {
          if (groupCoaches && !groupCoaches.has(entry.coach.slug)) return [];
          const website = websites.get(entry.coach.profileId);
          // A visibility change between queries removes the entry rather than
          // presenting stale public website content as an empty successful read.
          return website
            ? [
                Object.freeze({
                  ...entry,
                  coach: {
                    ...entry.coach,
                    ...(paths.has(entry.coach.slug)
                      ? { publicPath: paths.get(entry.coach.slug) }
                      : {}),
                  },
                  website,
                  areaLabel: directoryAreaLabel(entry.primaryLocation.location),
                }),
              ]
            : [];
        }),
      ),
      filters,
    });
  } catch {
    return Object.freeze({ status: "unavailable", filters });
  }
}

export async function publicCoachProfile(
  slug: string,
): Promise<PublicCoachProfileState> {
  if (!isCoachPublicSlug(slug)) {
    return Object.freeze({ status: "not-found" });
  }
  try {
    const coach = await publicCoachProfileRecord(slug);
    if (!coach) return Object.freeze({ status: "not-found" });
    const path = await publicCoachHandleRecord(slug, true);
    const schedule = await publicCoachAvailabilitySnapshot(coach.profileId);
    const website = await publicCoachWebsite(slug);
    // The verified public profile establishes publication eligibility. Optional
    // website content must not hide that profile when its separate read fails.
    return Object.freeze({
      status: "ready",
      coach: { ...coach, ...(path ? { publicPath: path.publicPath } : {}) },
      ...schedule,
      ...(website.status === "ready" ? { website: website.website } : {}),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  }
}

export async function currentCoachEditor(): Promise<CoachEditorState> {
  const result = await withAuthorizedActor(async (transaction, actor) => {
    const owner = await currentActorProjection(transaction, actor);
    const mayPrepare = canPrepareCoachProfile(owner.coachAccess.status);
    const coach = mayPrepare
      ? await currentOwnedCoachProfileRecord(transaction, actor)
      : null;
    const gyms = mayPrepare
      ? await activeCoachGymOptions(transaction, actor)
      : Object.freeze([]);
    return Object.freeze({
      coach,
      gyms,
      actorScope: authorizedActorScope(actor),
      actorIdentity: [owner.profileSlug, owner.runSlug, owner.role].join(":"),
      ownerDisplayName: owner.displayName,
      coachAccess: owner.coachAccess,
      applicationContact:
        owner.coachAccess.status === "pending" ||
        owner.coachAccess.status === "rejected"
          ? await currentOwnedCoachApplicationContact(transaction)
          : null,
    });
  });
  if (result.status !== "authorized") return result;
  return Object.freeze({ status: "authorized", ...result.value });
}

export async function currentCoachAccess() {
  const result = await withAuthorizedActor(async (transaction, actor) => {
    const owner = await currentActorProjection(transaction, actor);
    return owner.coachAccess;
  });
  if (result.status !== "authorized") return result;
  return Object.freeze({
    status: "authorized" as const,
    coachAccess: result.value,
  });
}

function existingBookingSiteLocation(coach: CoachProjection) {
  const { location, timezone, selectedGymId } = coach;
  const geocoded = location.source === "permanent-geocoding";
  return {
    timezone,
    selectedGymId,
    independentLocation: location.kind === "independent" ? {
      label: location.label,
      latitude: location.latitude,
      longitude: location.longitude,
      source: geocoded ? "permanent-geocoding" : "manual",
      provider: geocoded ? location.provider : null,
    } : null,
  } satisfies Pick<CoachProfileInput, "timezone" | "selectedGymId" | "independentLocation">;
}

function bookingSiteVersion(coach: CoachProjection) {
  return createHash("sha256")
    .update(JSON.stringify([
      coach.displayName,
      coach.bio,
      [...coach.disciplines].sort(),
      coach.primaryLocationId,
      existingBookingSiteLocation(coach),
    ]))
    .digest("hex");
}

export async function publishOwnedBookingSite(scope: string, version: string | null) {
  const result = await withAuthorizedActor(async (transaction, actor) => {
    if (authorizedActorScope(actor) !== scope)
      return { status: "forbidden" as const };
    const owner = await currentActorProjection(transaction, actor);
    if (!canOperateCoachSchedule(owner.coachAccess.status))
      return { status: "forbidden" as const };
    const coach = await currentOwnedCoachProfileRecord(transaction, actor);
    const confirmedVenue = coach?.locations.some((location) =>
      location.id === coach.primaryLocationId &&
      location.status === "active" &&
      Boolean(location.location.confirmedAt),
    );
    if (!coach || !owner.coachPortrait || !confirmedVenue)
      return { status: "details-required" as const };
    if (coach.visibility !== "visible" && bookingSiteVersion(coach) !== version)
      return { status: "conflict" as const };

    const slug = coach.visibility === "visible" ? coach.slug : await upsertOwnedCoachProfileRecord(transaction, {
      ...existingBookingSiteLocation(coach),
      displayName: coach.displayName,
      bio: coach.bio,
      disciplines: coach.disciplines,
      visibility: "visible",
      marketplaceListed: false,
    });
    return { status: "published" as const, slug, profileId: actor.profileId };
  }, { isolationLevel: "repeatable read" });
  if (result.status !== "authorized") return { status: result.status };
  if (result.value.status !== "published") return result.value;

  const { slug, profileId } = result.value;
  const url = await confirmedPublicBookingSitePath(slug, profileId);
  return url ? { status: "live" as const, slug, url } : { status: "unavailable" as const };
}

export async function confirmedPublicBookingSitePath(slug: string, profileId: string) {
  try {
    const coach = await publicCoachProfileRecord(slug);
    if (coach?.profileId !== profileId) return null;
    const handle = await publicCoachHandleRecord(slug, true);
    return coachProfileHref({ slug, publicPath: handle?.publicPath });
  } catch {
    return null;
  }
}

async function saveBookingSiteLocations(
  transaction: ActorDatabaseTransaction,
  coach: CoachProjection,
  selection: BookingSiteLocationSelection,
  createdProfile: boolean,
) {
  const activeLocations = coach.locations.filter((location) => location.status === "active");
  const currentPrimary = activeLocations.find((location) => location.id === coach.primaryLocationId);
  if (!currentPrimary) throw new CoachTrainingLocationConflictError();

  const locationsByVenue = new Map(
    activeLocations.map((location) => [
      bookingSiteLocationKey({ ...location.location, selectedGymId: location.selectedGymId }),
      location.id,
    ]),
  );
  const addedIds: string[] = [];
  for (const [index, input] of selection.newLocations.entries()) {
    const key = bookingSiteLocationKey(input);
    if (createdProfile && index === selection.primary) {
      if (input.kind === "independent" && input.publicName !== currentPrimary.publicName) {
        await updateOwnedCoachTrainingLocationRecord(transaction, currentPrimary.id, currentPrimary.updatedAt, input);
      }
      addedIds.push(currentPrimary.id);
      locationsByVenue.set(key, currentPrimary.id);
      continue;
    }

    const locationId = locationsByVenue.get(key) ??
      await createOwnedCoachTrainingLocationRecord(transaction, input);
    locationsByVenue.set(key, locationId);
    addedIds.push(locationId);
  }
  const primaryId = typeof selection.primary === "number"
    ? addedIds[selection.primary]
    : selection.primary;
  return primaryId;
}

export async function saveOwnedCoachProfile(
  input: CoachProfileInput,
  contact?: Readonly<{
    details: CoachApplicationContactDetails;
    expectedRevision: number;
  }>,
  setupScope?: string,
  locationSelection?: BookingSiteLocationSelection | null,
) {
  try {
    const result = await withAuthorizedActor(
      async (transaction, actor) => {
        const owner = await currentActorProjection(transaction, actor);
        let profileInput = input;
        let current: CoachProjection | null = null;
        if (setupScope !== undefined) {
          if (
            setupScope !== authorizedActorScope(actor) ||
            !canOperateCoachSchedule(owner.coachAccess.status)
          )
            return { outcome: "setup-access-changed" as const };
          current = await currentOwnedCoachProfileRecord(transaction, actor);
          if (current?.visibility === "visible")
            return { outcome: "setup-already-public" as const };
          if (typeof locationSelection?.primary === "string" &&
              !current?.locations.some((location) =>
                location.id === locationSelection.primary && location.status === "active",
              )) {
            return { outcome: "setup-location-conflict" as const };
          }
          profileInput = { ...input, visibility: "hidden" };
          if (current) profileInput = { ...profileInput, ...existingBookingSiteLocation(current) };
        }
        if (!canPrepareCoachProfile(owner.coachAccess.status)) {
          return Object.freeze({ outcome: "application-required" as const });
        }
        if (
          profileInput.visibility === "visible" &&
          !canOperateCoachSchedule(owner.coachAccess.status)
        ) {
          return Object.freeze({ outcome: "approval-required" as const });
        }
        const needsContact =
          owner.coachAccess.status === "pending" ||
          owner.coachAccess.status === "rejected";
        if (needsContact && !contact)
          return Object.freeze({ outcome: "contact-required" as const });
        const contactRevision =
          needsContact && contact
            ? await saveOwnedCoachApplicationContact(
                transaction,
                contact.details,
                contact.expectedRevision,
              )
            : undefined;
        const slug = await upsertOwnedCoachProfileRecord(transaction, profileInput);
        let savedSite = setupScope === undefined ? null : await currentOwnedCoachProfileRecord(transaction, actor);
        if (savedSite && locationSelection) {
          const primaryId = await saveBookingSiteLocations(transaction, savedSite, locationSelection, !current);
          if (primaryId !== savedSite.primaryLocationId) {
            const latest = await currentOwnedCoachProfileRecord(transaction, actor);
            const target = latest?.locations.find((location) =>
              location.id === primaryId && location.status === "active",
            );
            const primary = latest?.locations.find((location) => location.id === latest.primaryLocationId);
            if (!target || !primary) throw new CoachTrainingLocationConflictError();
            await setOwnedCoachPrimaryLocationRecord(
              transaction, target.id, target.updatedAt, primary.id, primary.updatedAt,
            );
          }
          savedSite = await currentOwnedCoachProfileRecord(transaction, actor);
        }
        if (setupScope !== undefined && !savedSite)
          throw new Error("Could not read the saved booking site draft");
        return Object.freeze({
          outcome: "saved" as const,
          slug,
          bookingSiteVersion: savedSite ? bookingSiteVersion(savedSite) : undefined,
          contactRevision,
        });
      },
      {
        rethrow: (error) =>
          error instanceof CoachApplicationContactConflictError ||
          (setupScope !== undefined && error instanceof CoachTrainingLocationConflictError),
        isolationLevel: setupScope === undefined ? undefined : "repeatable read",
      },
    );
    if (result.status !== "authorized") return result;
    return Object.freeze({ status: "authorized" as const, ...result.value });
  } catch (error) {
    if (setupScope !== undefined && error instanceof CoachTrainingLocationConflictError)
      return { status: "authorized", outcome: "setup-location-conflict" } as const;
    if (error instanceof CoachApplicationContactConflictError)
      return Object.freeze({
        status: "authorized" as const,
        outcome: "contact-conflict" as const,
      });
    throw error;
  }
}

type CoachTrainingLocationMutation =
  | Readonly<{
      status: "authorized";
      outcome: "saved" | "conflict";
      value?: string;
      slug?: string;
    }>
  | Readonly<{
      status: "preview" | "signed-out" | "forbidden" | "unavailable";
    }>;

async function mutateCoachTrainingLocation(
  mutation: Parameters<typeof withAuthorizedActor<string>>[0],
): Promise<CoachTrainingLocationMutation> {
  try {
    const result = await withAuthorizedActor(
      async (transaction, actor) => {
        const owner = await currentActorProjection(transaction, actor);
        if (!canPrepareCoachProfile(owner.coachAccess.status)) {
          return Object.freeze({ outcome: "conflict" as const });
        }
        const coach = await currentOwnedCoachProfileRecord(transaction, actor);
        if (!coach) return Object.freeze({ outcome: "conflict" as const });
        return Object.freeze({
          outcome: "saved" as const,
          value: await mutation(transaction, actor),
          slug: coach.slug,
        });
      },
      {
        rethrow: (error) => error instanceof CoachTrainingLocationConflictError,
      },
    );
    if (result.status !== "authorized") return result;
    return Object.freeze({ status: "authorized" as const, ...result.value });
  } catch (error) {
    if (error instanceof CoachTrainingLocationConflictError) {
      return Object.freeze({
        status: "authorized" as const,
        outcome: "conflict" as const,
      });
    }
    throw error;
  }
}

export function createOwnedCoachTrainingLocation(
  input: CoachTrainingLocationInput,
) {
  return mutateCoachTrainingLocation((transaction) =>
    createOwnedCoachTrainingLocationRecord(transaction, input),
  );
}

export function updateOwnedCoachTrainingLocation(
  locationId: string,
  expectedUpdatedAt: string,
  input: CoachTrainingLocationInput,
) {
  return mutateCoachTrainingLocation((transaction) => {
    if (!isCoachTrainingLocationId(locationId)) {
      throw new CoachTrainingLocationConflictError();
    }
    return updateOwnedCoachTrainingLocationRecord(
      transaction,
      locationId,
      expectedUpdatedAt,
      input,
    );
  });
}

export function setOwnedCoachPrimaryLocation(
  locationId: string,
  expectedLocationUpdatedAt: string,
  expectedPrimaryLocationId: string,
  expectedPrimaryUpdatedAt: string,
) {
  return mutateCoachTrainingLocation((transaction) => {
    if (
      !isCoachTrainingLocationId(locationId) ||
      !isCoachTrainingLocationId(expectedPrimaryLocationId)
    ) {
      throw new CoachTrainingLocationConflictError();
    }
    return setOwnedCoachPrimaryLocationRecord(
      transaction,
      locationId,
      expectedLocationUpdatedAt,
      expectedPrimaryLocationId,
      expectedPrimaryUpdatedAt,
    );
  });
}

export function deactivateOwnedCoachTrainingLocation(
  locationId: string,
  expectedLocationUpdatedAt: string,
  replacement: Readonly<{ id: string; expectedUpdatedAt: string }> | null,
) {
  return mutateCoachTrainingLocation((transaction) => {
    if (
      !isCoachTrainingLocationId(locationId) ||
      (replacement !== null && !isCoachTrainingLocationId(replacement.id))
    ) {
      throw new CoachTrainingLocationConflictError();
    }
    return deactivateOwnedCoachTrainingLocationRecord(
      transaction,
      locationId,
      expectedLocationUpdatedAt,
      replacement,
    );
  });
}

export async function submitCurrentCoachApplication() {
  const result = await withAuthorizedActor(async (transaction, actor) => {
    const owner = await currentActorProjection(transaction, actor);
    if (
      owner.coachAccess.status === "rejected" &&
      !(await currentOwnedCoachApplicationContact(transaction))
    )
      return "contact-required" as const;
    return submitOwnedCoachApplicationRecord(transaction);
  });
  if (result.status !== "authorized") return result;
  return Object.freeze({ status: result.value });
}

export async function currentCoachAvailabilityWorkspace(
  includeOccurrences = true,
): Promise<CoachAvailabilityWorkspaceState> {
  const result = await withAuthorizedActor(async (transaction, actor) => {
    const owner = await currentActorProjection(transaction, actor);
    const coach =
      owner.coachAccess.status === "not-applied"
        ? null
        : await currentOwnedCoachProfileRecord(transaction, actor);
    const mayOperate = canOperateCoachSchedule(owner.coachAccess.status);
    const slots =
      mayOperate && includeOccurrences
        ? await currentOwnedCoachAvailabilityRecords(transaction, actor)
        : Object.freeze([]);
    const rules = mayOperate
      ? await currentOwnedCoachAvailabilityRuleRecords(transaction, actor)
      : Object.freeze([]);
    return Object.freeze({
      coach,
      rules,
      slots,
      actorScope: [
        actor.authUserId,
        actor.profileId,
        actor.runId,
        actor.runRole,
      ].join(":"),
      actorIdentity: [owner.profileSlug, owner.runSlug, owner.role].join(":"),
      ownerDisplayName: owner.displayName,
      coachAccess: owner.coachAccess,
    });
  });
  if (result.status !== "authorized") return result;
  return Object.freeze({ status: "authorized", ...result.value });
}

type CoachAvailabilityMutation =
  | Readonly<{
      status: "authorized";
      outcome: "saved" | "conflict";
      slug?: string;
    }>
  | Readonly<{
      status: "preview" | "signed-out" | "forbidden" | "unavailable";
    }>;

async function mutateCoachAvailability(
  mutation: Parameters<typeof withAuthorizedActor<string>>[0],
): Promise<CoachAvailabilityMutation> {
  const result = await withAuthorizedActor(async (transaction, actor) => {
    const owner = await currentActorProjection(transaction, actor);
    if (!canOperateCoachSchedule(owner.coachAccess.status)) {
      return Object.freeze({ outcome: "conflict" as const });
    }
    const coach = await currentOwnedCoachProfileRecord(transaction, actor);
    if (!coach || coach.visibility !== "visible") {
      return Object.freeze({ outcome: "conflict" as const });
    }
    try {
      await mutation(transaction, actor);
      return Object.freeze({ outcome: "saved" as const, slug: coach.slug });
    } catch (error) {
      if (error instanceof CoachAvailabilityConflictError) {
        return Object.freeze({ outcome: "conflict" as const });
      }
      throw error;
    }
  });
  if (result.status !== "authorized") return result;
  return Object.freeze({ status: "authorized", ...result.value });
}

export function createOwnedCoachAvailability(input: CoachAvailabilityInput) {
  return mutateCoachAvailability((transaction) =>
    createOwnedCoachAvailabilityRecord(transaction, input),
  );
}

export function updateOwnedCoachAvailability(
  slotId: string,
  input: CoachAvailabilityInput,
) {
  return mutateCoachAvailability((transaction) =>
    updateOwnedCoachAvailabilityRecord(transaction, slotId, input),
  );
}

export function withdrawOwnedCoachAvailability(slotId: string) {
  return mutateCoachAvailability((transaction) =>
    withdrawOwnedCoachAvailabilityRecord(transaction, slotId),
  );
}

export function createOwnedCoachAvailabilityRule(
  input: CoachAvailabilityRuleInput,
) {
  return mutateCoachAvailability((transaction) =>
    createOwnedCoachAvailabilityRuleRecord(transaction, input),
  );
}

export function removeOwnedCoachAvailabilityRule(ruleId: string) {
  return mutateCoachAvailability((transaction) =>
    removeOwnedCoachAvailabilityRuleRecord(transaction, ruleId),
  );
}

export async function replaceOwnedCoachAvailabilityRules(
  rules: readonly CoachAvailabilityRuleInput[],
  expectedRules: readonly CoachAvailabilityRuleInput[],
): Promise<CoachAvailabilityMutation> {
  const result = await withAuthorizedActor(async (transaction, actor) => {
    const owner = await currentActorProjection(transaction, actor);
    if (!canOperateCoachSchedule(owner.coachAccess.status)) {
      return Object.freeze({ outcome: "conflict" as const });
    }
    const coach = await currentOwnedCoachProfileRecord(transaction, actor);
    if (!coach || coach.visibility !== "visible") {
      return Object.freeze({ outcome: "conflict" as const });
    }
    const ruleCount = await replaceOwnedCoachAvailabilityRuleRecords(
      transaction,
      rules,
      expectedRules,
    );
    return Object.freeze({
      outcome: ruleCount === -1 ? ("conflict" as const) : ("saved" as const),
      slug: coach.slug,
    });
  });
  if (result.status !== "authorized") return result;
  return Object.freeze({ status: "authorized", ...result.value });
}
