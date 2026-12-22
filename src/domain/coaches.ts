import { isPersistedLocationProvider } from "@/domain/locations";

export const COACH_DISCIPLINES = Object.freeze([
  "Boxing",
  "Muay Thai",
  "Kickboxing",
  "Brazilian Jiu-Jitsu",
  "MMA",
  "Wrestling",
  "Fitness",
  "Wellness",
] as const);

export type CoachDiscipline = (typeof COACH_DISCIPLINES)[number];
export type CoachVisibility = "visible" | "hidden";
export type CoachApplicationStatus =
  "pending" | "approved" | "rejected" | "suspended";
export type CoachAccessStatus = "not-applied" | CoachApplicationStatus | "demo";
export type CoachTrustKind = "verified" | "demo";
export type CoachAccessProjection = Readonly<{
  status: CoachAccessStatus;
  submittedAt: string | null;
  decisionReason: string | null;
  verificationPolicyVersion: string | null;
}>;
export type CoachLocationSource = "manual" | "permanent-geocoding";
export type CoachTrainingLocationStatus = "active" | "inactive";
export const COACH_AVAILABILITY_DURATIONS = Object.freeze([
  30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180,
] as const);
export type CoachAvailabilityDuration =
  (typeof COACH_AVAILABILITY_DURATIONS)[number];
export type CoachAvailabilityStatus = "open" | "held" | "booked" | "withdrawn";
export type CoachBookingRequestEligibility =
  "requestable" | "booked" | "withdrawn" | "unavailable";
export type CoachAvailabilityIsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type CoachDirectoryFilters = Readonly<{
  query: string;
  discipline: CoachDiscipline | null;
  location: string;
  serviceMode: "private-training" | null;
  /** Explore-only filters; omitted by legacy and Home callers. */
  disciplines?: readonly CoachDiscipline[];
  sessionFormat?: "private" | "group";
  savedOnly?: boolean;
}>;

export type CoachProfileInput = Readonly<{
  displayName: string;
  bio: string;
  disciplines: readonly CoachDiscipline[];
  timezone: string;
  visibility: CoachVisibility;
  /** Omitted by older clients so an existing listing choice is retained. */
  marketplaceListed?: boolean;
  selectedGymId: string | null;
  independentLocation: Readonly<{
    label: string;
    latitude: number;
    longitude: number;
    source: CoachLocationSource;
    provider: string | null;
  }> | null;
}>;

export type CoachTrainingLocationInput =
  | Readonly<{
      kind: "gym";
      selectedGymId: string;
    }>
  | Readonly<{
      kind: "independent";
      publicName: string;
      label: string;
      latitude: number;
      longitude: number;
      source: CoachLocationSource;
      provider: string | null;
    }>;

export type CoachTrainingLocation = Readonly<{
  id: string;
  publicName: string;
  timezone: string;
  selectedGymId: string | null;
  gymName: string | null;
  location: Readonly<{
    kind: "gym" | "independent";
    label: string;
    latitude: number;
    longitude: number;
    source: "fixture" | "manual" | "permanent-geocoding";
    provider: string | null;
    confirmedAt: string;
  }>;
  status: CoachTrainingLocationStatus;
  isPrimary: boolean;
  sortOrder: number;
  deactivatedAt: string | null;
  recordSource: "fixture" | "user";
  updatedAt: string;
}>;

export type CoachProjection = Readonly<{
  /** Present only after explicit public-handle confirmation on a visible coach. */
  publicPath?: string;
  profileId: string;
  slug: string;
  displayName: string;
  bio: string;
  serviceMode: "private-training";
  timezone: string;
  primaryLocationId: string;
  locations: readonly CoachTrainingLocation[];
  /** Compatibility alias for the active primary location during COR0014. */
  selectedGymId: string | null;
  /** Compatibility alias for the active primary location during COR0014. */
  gymName: string | null;
  /** Compatibility alias for the active primary location during COR0014. */
  location: Readonly<{
    kind: "gym" | "independent";
    label: string;
    latitude: number;
    longitude: number;
    source: "fixture" | "manual" | "permanent-geocoding";
    provider: string | null;
    confirmedAt: string;
  }>;
  visibility: "visible" | "hidden";
  marketplaceListed?: boolean;
  recordSource: "fixture" | "user";
  trustKind: CoachTrustKind | null;
  portraitUrl: string | null;
  disciplines: readonly CoachDiscipline[];
}>;

export type CoachAvailabilityLocationSnapshot = Readonly<{
  trainingLocationId: string | null;
  name: string;
  kind: "gym" | "independent";
  selectedGymId: string | null;
  gymName: string | null;
  label: string;
  latitude: number;
  longitude: number;
  source: "fixture" | "manual" | "permanent-geocoding";
  provider: string | null;
  confirmedAt: string;
}>;

export type CoachAvailabilitySlotProjection = Readonly<{
  id: string;
  startsAt: string;
  endsAt: string;
  coachTimezone: string;
  location: CoachAvailabilityLocationSnapshot;
}>;

export type PublicCoachAvailabilitySlot = CoachAvailabilitySlotProjection &
  Readonly<{
    requestEligibility: CoachBookingRequestEligibility;
  }>;

export type CoachBookingRequestEligibilityProjection = Readonly<{
  slotId: string;
  eligibility: CoachBookingRequestEligibility;
  databaseTime: string;
}>;

export const MAX_COACH_DIRECTORY_TODAY_SLOTS = 64;

export type CoachDirectoryEntry = Readonly<{
  coach: CoachProjection;
  primaryLocation: CoachTrainingLocation;
  todaySlots: readonly PublicCoachAvailabilitySlot[];
  /** Optional for legacy fixtures; live directory reads always supply version 1. */
  website?: import("./coach-website").CoachWebsiteCard;
  /** Null/absent means unavailable, never a successful zero-review count. */
  reviewSummary?: import("./coach-reviews").ReviewSummary | null;
  /** Derived from the public primary training point; never a private address. */
  areaLabel?: string | null;
}>;

export type OwnedCoachAvailabilitySlot = CoachAvailabilitySlotProjection &
  Readonly<{
    status: CoachAvailabilityStatus;
    recurrenceRuleId: string | null;
    recurrenceLocalDate: string | null;
  }>;

export type OwnedCoachAvailabilityRule = Readonly<{
  id: string;
  locationId: string;
  locationUpdatedAt: string;
  isoWeekday: CoachAvailabilityIsoWeekday;
  localStartTime: string;
  coachTimezone: string;
}>;

export type CoachAvailabilityRuleInput = Readonly<{
  locationId: string;
  locationUpdatedAt: string;
  isoWeekday: CoachAvailabilityIsoWeekday;
  localStartTime: string;
}>;

export type CoachAvailabilityRuleInputResult =
  | Readonly<{ valid: true; value: CoachAvailabilityRuleInput }>
  | Readonly<{ valid: false; errors: readonly string[] }>;

export type CoachAvailabilityRuleSetInputResult =
  | Readonly<{
      valid: true;
      value: Readonly<{
        keys: readonly string[];
        rules: readonly CoachAvailabilityRuleInput[];
      }>;
    }>
  | Readonly<{ valid: false; errors: readonly string[] }>;

export function isCoachBookingRequestEligibility(
  value: unknown,
): value is CoachBookingRequestEligibility {
  return (
    value === "requestable" ||
    value === "booked" ||
    value === "withdrawn" ||
    value === "unavailable"
  );
}

export type CoachAvailabilityInput = Readonly<{
  localStart: string;
  durationMinutes: CoachAvailabilityDuration;
  refreshLocation: boolean;
}>;

export type CoachAvailabilityInputResult =
  | Readonly<{ valid: true; value: CoachAvailabilityInput }>
  | Readonly<{ valid: false; errors: readonly string[] }>;

export type CoachGymOption = Readonly<{
  id: string;
  name: string;
  locationLabel: string;
  timezone: string;
}>;

export type CoachDirectoryState =
  | Readonly<{
      status: "ready";
      entries: readonly CoachDirectoryEntry[];
      filters: CoachDirectoryFilters;
    }>
  | Readonly<{ status: "unavailable"; filters: CoachDirectoryFilters }>;

export function coachDirectoryDisciplines(
  filters: CoachDirectoryFilters,
): readonly CoachDiscipline[] {
  const requested =
    filters.disciplines ?? (filters.discipline ? [filters.discipline] : []);
  return COACH_DISCIPLINES.filter((discipline) =>
    requested.includes(discipline),
  );
}

/** Public category alternatives are a union; each directory row appears once. */
export function filterCoachDirectoryDisciplines(
  entries: readonly CoachDirectoryEntry[],
  filters: CoachDirectoryFilters,
) {
  const selected = coachDirectoryDisciplines(filters);
  return selected.length
    ? entries.filter(({ coach }) =>
        selected.some((discipline) => coach.disciplines.includes(discipline)),
      )
    : entries;
}

export function resolveCoachPrimaryLocation(
  coach: CoachProjection,
): CoachTrainingLocation | null {
  const matches = coach.locations.filter(
    (location) =>
      location.id === coach.primaryLocationId &&
      location.status === "active" &&
      location.isPrimary &&
      location.timezone === coach.timezone,
  );
  return matches.length === 1 ? matches[0]! : null;
}

export type PublicCoachProfileState =
  | Readonly<{
      status: "ready";
      coach: CoachProjection;
      slots: readonly PublicCoachAvailabilitySlot[];
      databaseTime: string;
      /** Optional for legacy fixtures; live public reads supply version 1. */
      website?: import("./coach-website").CoachWebsite;
    }>
  | Readonly<{ status: "not-found" | "unavailable" }>;

export type CoachEditorState =
  | Readonly<{
      status: "authorized";
      coach: CoachProjection | null;
      gyms: readonly CoachGymOption[];
      actorScope: string;
      actorIdentity: string;
      ownerDisplayName: string;
      coachAccess: CoachAccessProjection;
      applicationContact?:
        import("./coach-application-contact").CoachApplicationContact | null;
    }>
  | Readonly<{
      status: "preview" | "signed-out" | "forbidden" | "unavailable";
    }>;

export type CoachAvailabilityWorkspaceState =
  | Readonly<{
      status: "authorized";
      coach: CoachProjection | null;
      rules: readonly OwnedCoachAvailabilityRule[];
      slots: readonly OwnedCoachAvailabilitySlot[];
      actorScope: string;
      actorIdentity: string;
      ownerDisplayName: string;
      coachAccess: CoachAccessProjection;
    }>
  | Readonly<{
      status: "preview" | "signed-out" | "forbidden" | "unavailable";
    }>;

export type CoachProfileInputResult =
  | Readonly<{ valid: true; value: CoachProfileInput }>
  | Readonly<{ valid: false; errors: readonly string[] }>;

export type CoachTrainingLocationInputResult =
  | Readonly<{ valid: true; value: CoachTrainingLocationInput }>
  | Readonly<{ valid: false; errors: readonly string[] }>;

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function normalizeSingleLine(value: unknown) {
  return typeof value === "string" ? value.trim().replaceAll(/\s+/g, " ") : "";
}

function normalizeParagraph(value: unknown) {
  return typeof value === "string" ? value.trim().replaceAll(/\s+/g, " ") : "";
}

function isCoachDiscipline(value: unknown): value is CoachDiscipline {
  return (
    typeof value === "string" &&
    COACH_DISCIPLINES.some((discipline) => discipline === value)
  );
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function isCoachAvailabilityDuration(
  value: number,
): value is CoachAvailabilityDuration {
  return COACH_AVAILABILITY_DURATIONS.some((duration) => duration === value);
}

function isValidLocalDateTime(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const [, year, month, day, hour, minute] = match;
  const parts = [year, month, day, hour, minute].map(Number);
  const candidate = new Date(
    Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4]),
  );
  return (
    candidate.getUTCFullYear() === parts[0] &&
    candidate.getUTCMonth() === parts[1] - 1 &&
    candidate.getUTCDate() === parts[2] &&
    candidate.getUTCHours() === parts[3] &&
    candidate.getUTCMinutes() === parts[4]
  );
}

function finiteCoordinate(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export const COACH_DIRECTORY_QUERY_LIMIT = 80;

export function normalizeCoachDirectoryFilters(
  searchParams: Readonly<Record<string, string | string[] | undefined>>,
): CoachDirectoryFilters {
  const query = normalizeSingleLine(firstValue(searchParams.q)).slice(
    0,
    COACH_DIRECTORY_QUERY_LIMIT,
  );
  const location = normalizeSingleLine(firstValue(searchParams.location)).slice(
    0,
    120,
  );
  const disciplineValue = firstValue(searchParams.discipline);
  const serviceValue = firstValue(searchParams.service);
  return Object.freeze({
    query,
    discipline: isCoachDiscipline(disciplineValue) ? disciplineValue : null,
    location,
    serviceMode:
      serviceValue === "private-training" ? "private-training" : null,
  });
}

export function validateCoachProfileInput(input: {
  displayName?: unknown;
  bio?: unknown;
  disciplines?: readonly unknown[];
  timezone?: unknown;
  visibility?: unknown;
  selectedGymId?: unknown;
  locationLabel?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  locationSource?: unknown;
  locationProvider?: unknown;
  locationConfirmation?: unknown;
}): CoachProfileInputResult {
  const errors: string[] = [];
  const displayName = normalizeSingleLine(input.displayName);
  const bio = normalizeParagraph(input.bio);
  const timezone = normalizeSingleLine(input.timezone);
  const visibility =
    input.visibility === "unlisted" || input.visibility === "marketplace"
      ? "visible"
      : input.visibility;
  const selectedGymId = normalizeSingleLine(input.selectedGymId) || null;
  const requestedDisciplines = input.disciplines ?? [];
  const disciplines = Array.from(
    new Set(requestedDisciplines.filter(isCoachDiscipline)),
  );

  if (displayName.length < 2 || displayName.length > 80) {
    errors.push("Display name must be between 2 and 80 characters.");
  }
  if (bio.length < 40 || bio.length > 1200) {
    errors.push("Biography must be between 40 and 1,200 characters.");
  }
  if (
    disciplines.length < 1 ||
    disciplines.length > 4 ||
    disciplines.length !== requestedDisciplines.length
  ) {
    errors.push("Choose between one and four supported disciplines.");
  }
  if (
    timezone.length < 3 ||
    timezone.length > 80 ||
    !/^(?:UTC|[A-Za-z_]+\/[A-Za-z0-9_+.-]+(?:\/[A-Za-z0-9_+.-]+)*)$/.test(
      timezone,
    )
  ) {
    errors.push("Choose a valid IANA timezone such as Europe/Berlin.");
  }
  if (visibility !== "visible" && visibility !== "hidden") {
    errors.push("Choose whether the coach profile is visible or hidden.");
  }
  if (selectedGymId && !isUuid(selectedGymId)) {
    errors.push("The selected gym is invalid.");
  }

  let independentLocation: CoachProfileInput["independentLocation"] = null;
  if (!selectedGymId) {
    const label = normalizeSingleLine(input.locationLabel);
    const latitude = finiteCoordinate(input.latitude);
    const longitude = finiteCoordinate(input.longitude);
    const source = input.locationSource;
    const provider = normalizeSingleLine(input.locationProvider) || null;

    if (label.length < 2 || label.length > 240) {
      errors.push(
        "Public location label must be between 2 and 240 characters.",
      );
    }
    if (latitude === null || latitude < -90 || latitude > 90) {
      errors.push("Latitude must be between -90 and 90.");
    }
    if (longitude === null || longitude < -180 || longitude > 180) {
      errors.push("Longitude must be between -180 and 180.");
    }
    if (source !== "manual" && source !== "permanent-geocoding") {
      errors.push("The public location source is invalid.");
    }
    if (source === "manual" && provider !== null) {
      errors.push("Manual locations cannot claim a geocoding provider.");
    }
    if (
      source === "permanent-geocoding" &&
      !isPersistedLocationProvider(provider)
    ) {
      errors.push(
        "Permanent geocoding requires a confirmed supported provider result.",
      );
    }
    if (input.locationConfirmation !== "confirmed") {
      errors.push("Confirm the public location before saving the profile.");
    }
    if (
      label.length >= 2 &&
      label.length <= 240 &&
      latitude !== null &&
      longitude !== null &&
      (source === "manual" || source === "permanent-geocoding")
    ) {
      independentLocation = Object.freeze({
        label,
        latitude,
        longitude,
        source,
        provider,
      });
    }
  }

  if (errors.length > 0) {
    return Object.freeze({ valid: false, errors: Object.freeze(errors) });
  }

  return Object.freeze({
    valid: true,
    value: Object.freeze({
      displayName,
      bio,
      disciplines: Object.freeze(disciplines),
      timezone,
      visibility: visibility as CoachVisibility,
      ...(input.visibility === "unlisted"
        ? { marketplaceListed: false }
        : input.visibility === "marketplace"
          ? { marketplaceListed: true }
          : {}),
      selectedGymId,
      independentLocation,
    }),
  });
}

export function validateCoachTrainingLocationInput(input: {
  kind?: unknown;
  selectedGymId?: unknown;
  publicName?: unknown;
  locationLabel?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  locationSource?: unknown;
  locationProvider?: unknown;
  locationConfirmation?: unknown;
}): CoachTrainingLocationInputResult {
  const errors: string[] = [];

  if (input.kind === "gym") {
    const selectedGymId = normalizeSingleLine(input.selectedGymId);
    if (!isUuid(selectedGymId)) {
      errors.push("Choose a valid reviewed gym.");
    }
    if (errors.length > 0) {
      return Object.freeze({ valid: false, errors: Object.freeze(errors) });
    }
    return Object.freeze({
      valid: true,
      value: Object.freeze({ kind: "gym", selectedGymId }),
    });
  }

  if (input.kind !== "independent") {
    return Object.freeze({
      valid: false,
      errors: Object.freeze(["Choose a training-location type."]),
    });
  }

  const publicName = normalizeSingleLine(input.publicName);
  const label = normalizeSingleLine(input.locationLabel);
  const latitude = finiteCoordinate(input.latitude);
  const longitude = finiteCoordinate(input.longitude);
  const source = input.locationSource;
  const provider = normalizeSingleLine(input.locationProvider) || null;

  if (publicName.length < 2 || publicName.length > 240) {
    errors.push("Location name must be between 2 and 240 characters.");
  }
  if (label.length < 2 || label.length > 240) {
    errors.push("Public location label must be between 2 and 240 characters.");
  }
  if (latitude === null || latitude < -90 || latitude > 90) {
    errors.push("Latitude must be between -90 and 90.");
  }
  if (longitude === null || longitude < -180 || longitude > 180) {
    errors.push("Longitude must be between -180 and 180.");
  }
  if (source !== "manual" && source !== "permanent-geocoding") {
    errors.push("The public location source is invalid.");
  }
  if (source === "manual" && provider !== null) {
    errors.push("Manual locations cannot claim a geocoding provider.");
  }
  if (
    source === "permanent-geocoding" &&
    !isPersistedLocationProvider(provider)
  ) {
    errors.push(
      "Permanent geocoding requires a confirmed supported provider result.",
    );
  }
  if (input.locationConfirmation !== "confirmed") {
    errors.push("Confirm the public location before saving it.");
  }

  if (
    errors.length > 0 ||
    latitude === null ||
    longitude === null ||
    (source !== "manual" && source !== "permanent-geocoding")
  ) {
    return Object.freeze({ valid: false, errors: Object.freeze(errors) });
  }

  return Object.freeze({
    valid: true,
    value: Object.freeze({
      kind: "independent",
      publicName,
      label,
      latitude,
      longitude,
      source,
      provider,
    }),
  });
}

export function validateCoachAvailabilityInput(input: {
  localStart?: unknown;
  durationMinutes?: unknown;
  refreshLocation?: unknown;
}): CoachAvailabilityInputResult {
  const errors: string[] = [];
  const localStart = normalizeSingleLine(input.localStart);
  const durationMinutes = Number(input.durationMinutes);

  if (!isValidLocalDateTime(localStart)) {
    errors.push("Choose a valid local start date and time.");
  } else if (Number(localStart.slice(-2)) % 15 !== 0) {
    errors.push("Start times must use a 15-minute boundary.");
  }
  if (!isCoachAvailabilityDuration(durationMinutes)) {
    errors.push(
      "Session duration must be between 30 and 180 minutes in 15-minute steps.",
    );
  }

  if (errors.length > 0) {
    return Object.freeze({ valid: false, errors: Object.freeze(errors) });
  }

  return Object.freeze({
    valid: true,
    value: Object.freeze({
      localStart,
      durationMinutes: durationMinutes as CoachAvailabilityDuration,
      refreshLocation: input.refreshLocation === true,
    }),
  });
}

export function validateCoachAvailabilityRuleInput(input: {
  locationId?: unknown;
  locationUpdatedAt?: unknown;
  isoWeekday?: unknown;
  localStartTime?: unknown;
}): CoachAvailabilityRuleInputResult {
  const errors: string[] = [];
  const locationId = normalizeSingleLine(input.locationId);
  const locationUpdatedAt =
    typeof input.locationUpdatedAt === "string" ? input.locationUpdatedAt : "";
  const isoWeekday = Number(input.isoWeekday);
  const localStartTime = normalizeSingleLine(input.localStartTime);

  if (!isUuid(locationId)) {
    errors.push("Choose a valid training location.");
  }
  if (
    locationUpdatedAt.length < 20 ||
    locationUpdatedAt.length > 40 ||
    /[\u0000-\u001f\u007f]/u.test(locationUpdatedAt)
  ) {
    errors.push("Refresh the training locations before saving the schedule.");
  }
  if (!Number.isInteger(isoWeekday) || isoWeekday < 1 || isoWeekday > 7) {
    errors.push("Choose a weekday from Monday through Sunday.");
  }
  if (!/^(?:[01]\d|2[0-2]):00$/.test(localStartTime)) {
    errors.push(
      "Choose a whole-hour start between 00:00 and 22:00 local time.",
    );
  }

  if (errors.length > 0) {
    return Object.freeze({ valid: false, errors: Object.freeze(errors) });
  }

  return Object.freeze({
    valid: true,
    value: Object.freeze({
      locationId,
      locationUpdatedAt,
      isoWeekday: isoWeekday as CoachAvailabilityIsoWeekday,
      localStartTime,
    }),
  });
}

const MAX_COACH_AVAILABILITY_RULES = 7 * 23;
const MAX_COACH_AVAILABILITY_RULE_SET_PAYLOAD_BYTES = 32 * 1024;

export function coachAvailabilityCellKey(
  rule: Pick<CoachAvailabilityRuleInput, "isoWeekday" | "localStartTime">,
) {
  return `${rule.isoWeekday}|${rule.localStartTime}`;
}

export function coachAvailabilityRuleKey(
  rule: Pick<
    CoachAvailabilityRuleInput,
    "locationId" | "isoWeekday" | "localStartTime"
  >,
) {
  return `${rule.locationId}|${coachAvailabilityCellKey(rule)}`;
}

export function validateCoachAvailabilityRuleSetInput(
  input: unknown,
): CoachAvailabilityRuleSetInputResult {
  if (
    typeof input !== "string" ||
    new TextEncoder().encode(input).byteLength >
      MAX_COACH_AVAILABILITY_RULE_SET_PAYLOAD_BYTES
  ) {
    return Object.freeze({
      valid: false,
      errors: Object.freeze(["The working-week selection is invalid."]),
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    parsed = null;
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_COACH_AVAILABILITY_RULES) {
    return Object.freeze({
      valid: false,
      errors: Object.freeze(["The working-week selection is invalid."]),
    });
  }

  const rules: CoachAvailabilityRuleInput[] = [];
  const cellKeys = new Set<string>();
  for (const entry of parsed) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      Object.keys(entry).toSorted().join("|") !==
        "isoWeekday|localStartTime|locationId|locationUpdatedAt"
    ) {
      return Object.freeze({
        valid: false,
        errors: Object.freeze(["The working-week selection is invalid."]),
      });
    }
    const record = entry as Record<string, unknown>;
    const validation = validateCoachAvailabilityRuleInput({
      locationId: record.locationId,
      locationUpdatedAt: record.locationUpdatedAt,
      isoWeekday: record.isoWeekday,
      localStartTime: record.localStartTime,
    });
    if (!validation.valid) return validation;
    const cellKey = coachAvailabilityCellKey(validation.value);
    if (cellKeys.has(cellKey)) {
      return Object.freeze({
        valid: false,
        errors: Object.freeze([
          "The working-week selection contains a duplicate hour.",
        ]),
      });
    }
    cellKeys.add(cellKey);
    rules.push(validation.value);
  }

  rules.sort(
    (left, right) =>
      left.isoWeekday - right.isoWeekday ||
      left.localStartTime.localeCompare(right.localStartTime) ||
      left.locationId.localeCompare(right.locationId),
  );
  const sortedKeys = rules.map(coachAvailabilityRuleKey);
  return Object.freeze({
    valid: true,
    value: Object.freeze({
      keys: Object.freeze(sortedKeys),
      rules: Object.freeze(rules),
    }),
  });
}

export function isCoachAvailabilitySlotId(value: string) {
  return isUuid(value);
}

export function isCoachAvailabilityRuleId(value: string) {
  return isUuid(value);
}

export function isCoachTrainingLocationId(value: string) {
  return isUuid(value);
}

function dateTimePart(
  parts: Intl.DateTimeFormatPart[],
  type: Intl.DateTimeFormatPartTypes,
) {
  return parts.find((part) => part.type === type)?.value ?? "";
}

export function localDateTimeValue(value: Date | string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  return `${dateTimePart(parts, "year")}-${dateTimePart(parts, "month")}-${dateTimePart(parts, "day")}T${dateTimePart(parts, "hour")}:${dateTimePart(parts, "minute")}`;
}

export function defaultCoachSlotLocalStart(timeZone: string, now = new Date()) {
  const earliest = now.getTime() + 30 * 60 * 1000;
  const rounded = Math.ceil(earliest / (15 * 60 * 1000)) * 15 * 60 * 1000;
  return localDateTimeValue(new Date(rounded), timeZone);
}

export function isCoachPublicSlug(value: string) {
  return (
    value.length > 0 &&
    value.length <= 80 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}
