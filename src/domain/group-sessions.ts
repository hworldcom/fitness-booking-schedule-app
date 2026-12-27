import { parseSessionTypes, type SessionType } from "./session-types";
import { COACH_DISCIPLINES, type CoachDiscipline } from "./coaches";
import {
  GROUP_SERIES_DAYS,
  parseGroupRecurrence,
  validCalendarDate,
  type GroupRecurrence,
} from "./group-recurrence";

export const GROUP_SESSION_STATUSES = [
  "draft",
  "open",
  "confirmed",
  "cancelled",
  "not-confirmed",
] as const;
export const GROUP_REGISTRATION_STATUSES = [
  "pending",
  "active",
  "declined",
  "approval-expired",
  "withdrawn",
  "session-cancelled",
  "session-not-confirmed",
] as const;
export type GroupSessionStatus = (typeof GROUP_SESSION_STATUSES)[number];
export type GroupRegistrationStatus =
  (typeof GROUP_REGISTRATION_STATUSES)[number];
export type GroupCursor = Readonly<{ at: string; id: string }>;
export type GroupVenue = Readonly<{
  id: string;
  name: string;
  label: string;
  kind: "gym" | "independent";
  latitude: number;
  longitude: number;
}>;
export const GROUP_AUDIENCES = ["everyone", "community"] as const;
export type GroupAudience = (typeof GROUP_AUDIENCES)[number];
export const GROUP_PRICE_MODES = ["free", "paid", "donation"] as const;
export type GroupPriceMode = (typeof GROUP_PRICE_MODES)[number];
export type GroupSeriesOccurrence = Readonly<{
  slug: string;
  startsAt: string;
  endsAt: string;
}>;

export type GroupSession = Readonly<{
  audience?: GroupAudience;
  seriesId?: string;
  recurrence?: GroupRecurrence;
  seriesDates?: readonly GroupSeriesOccurrence[];
  sessionType?: SessionType | null;
  id: string;
  slug: string;
  title: string;
  description: string;
  discipline: CoachDiscipline;
  intendedLevel: string;
  venue: GroupVenue;
  startsAt: string;
  endsAt: string;
  decisionDeadlineAt: string;
  minimumParticipants: number;
  maximumParticipants: number | null;
  priceCents: number;
  priceMode?: GroupPriceMode;
  currency: "EUR";
  status: GroupSessionStatus;
  displayStatus: GroupSessionStatus | "ended";
  revision: number;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  confirmedAt: string | null;
  closedAt: string | null;
  coach: Readonly<{
    slug: string;
    name: string;
    trustKind: "verified" | "demo" | null;
  }>;
  participantCount: number;
  approvedParticipantCount: number;
  canJoin: boolean;
  canConfirm: boolean;
  canCancel: boolean;
  canEdit: boolean;
}>;

export function isCoachGroupClass(
  session: Pick<GroupSession, "seriesId" | "recurrence" | "sessionType">,
) {
  return Boolean(
    session.seriesId ||
    session.recurrence ||
    session.sessionType?.format === "group",
  );
}
export type GroupRegistration = Readonly<{
  id: string;
  status: GroupRegistrationStatus;
  createdAt: string;
  resolvedAt: string | null;
  canWithdraw: boolean;
  decidedAt: string | null;
}>;
export type GroupParticipation = Readonly<{
  session: GroupSession;
  registration: GroupRegistration;
}>;
export type GroupRosterItem = Readonly<{
  canDecide: boolean;
  decidedAt: string | null;
  id: string;
  name: string;
  initials: string;
  status: GroupRegistrationStatus;
  createdAt: string;
  resolvedAt: string | null;
}>;
export type GroupPage<T> = Readonly<{
  items: readonly T[];
  nextCursor: GroupCursor | null;
}>;
export type GroupDraftInput = Readonly<{
  audience?: GroupAudience;
  recurrence?: GroupRecurrence | null;
  sessionTypeId?: string | null;
  sessionTypeRevision?: number | null;
  id: string;
  expectedRevision: number | null;
  title: string;
  description: string;
  discipline: CoachDiscipline;
  intendedLevel: string;
  locationId: string;
  startsAt: string;
  endsAt: string;
  decisionDeadlineAt: string;
  minimumParticipants: number;
  maximumParticipants: number | null;
  priceCents: number;
  priceMode?: GroupPriceMode;
}>;
export type GroupSessionCommand =
  | Readonly<{ action: "save-draft"; args: GroupDraftInput }>
  | Readonly<{
      action: "delete-draft" | "publish";
      args: { id: string; expectedRevision: number };
    }>
  | Readonly<{
      action: "join" | "withdraw";
      args: { id: string; registrationId: string };
    }>
  | Readonly<{
      action: "approve-registration" | "decline-registration";
      args: { id: string; registrationId: string };
    }>
  | Readonly<{ action: "detail" | "confirm" | "cancel"; args: { id: string } }>
  | Readonly<{
      action: "roster";
      args: { id: string; after?: GroupCursor | null };
    }>
  | Readonly<{
      action: "owner-list" | "registrations";
      args: { after?: GroupCursor | null };
    }>;
export type PublicGroupQuery =
  | Readonly<{
      action: "list";
      args: {
        discipline?: CoachDiscipline | null;
        sessionTypeId?: string | null;
        week?: string;
        location?: string;
        after?: GroupCursor | null;
      };
    }>
  | Readonly<{ action: "detail"; args: { slug: string } }>;
export type GroupMutationResult = Readonly<{
  outcome:
    | "saved"
    | "deleted"
    | "joined"
    | "withdrawn"
    | "confirmed"
    | "cancelled"
    | "approved"
    | "declined"
    | "unavailable";
  session?: GroupSession;
  registration?: GroupRegistration | null;
}>;
export type GroupResultMap = {
  publish: Readonly<{
    outcome: "published" | "changed" | "conflict" | "unavailable";
    reason:
      | "draft-changed"
      | "venue-changed"
      | "schedule-conflict"
      | "unavailable"
      | null;
    session: GroupSession;
  }>;
  "save-draft": GroupMutationResult;
  "delete-draft": GroupMutationResult;
  join: GroupMutationResult;
  withdraw: GroupMutationResult;
  "approve-registration": GroupMutationResult;
  "decline-registration": GroupMutationResult;
  confirm: GroupMutationResult;
  cancel: GroupMutationResult;
  detail: Readonly<{
    session: GroupSession;
    registration: GroupRegistration | null;
  }>;
  roster: GroupPage<GroupRosterItem>;
  "owner-list": GroupPage<GroupSession>;
  registrations: GroupPage<GroupParticipation>;
  "public-list": GroupPage<GroupSession>;
  "public-detail": Readonly<{ session: GroupSession | null }>;
};

export class GroupSessionResultError extends Error {
  constructor() {
    super("Invalid group-session result.");
  }
}
function object(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new GroupSessionResultError();
  const row = value as Record<string, unknown>;
  if (
    required.some((k) => !Object.hasOwn(row, k)) ||
    Object.keys(row).some((k) => !required.includes(k) && !optional.includes(k))
  )
    throw new GroupSessionResultError();
  return row;
}
function text(value: unknown, min: number, max: number): string {
  if (
    typeof value !== "string" ||
    [...value].length < min ||
    [...value].length > max
  )
    throw new GroupSessionResultError();
  return value;
}
function integer(value: unknown, min = 0, max = 2147483647): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  )
    throw new GroupSessionResultError();
  return value;
}
function enumeration<const T extends readonly string[]>(
  value: unknown,
  values: T,
): T[number] {
  if (typeof value !== "string" || !values.includes(value))
    throw new GroupSessionResultError();
  return value as T[number];
}
function uuid(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new GroupSessionResultError();
  return value;
}
function time(value: unknown, preservePrecision = false): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    ) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new GroupSessionResultError();
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const days = [
    31,
    year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > days[month - 1] ||
    Number(value.slice(11, 13)) > 23 ||
    Number(value.slice(14, 16)) > 59 ||
    Number(value.slice(17, 19)) > 59
  )
    throw new GroupSessionResultError();
  return preservePrecision ? value : new Date(value).toISOString();
}
function nullableTime(value: unknown) {
  return value === null ? null : time(value);
}
function bool(value: unknown): boolean {
  if (typeof value !== "boolean") throw new GroupSessionResultError();
  return value;
}
function cursor(value: unknown): GroupCursor | null {
  if (value === null || value === undefined) return null;
  const row = object(value, ["at", "id"]);
  // Keep database microseconds: rounding a cursor to milliseconds can repeat or skip rows.
  return Object.freeze({ at: time(row.at, true), id: uuid(row.id) });
}
const draftKeys = [
  "id",
  "expectedRevision",
  "title",
  "description",
  "discipline",
  "intendedLevel",
  "locationId",
  "startsAt",
  "endsAt",
  "decisionDeadlineAt",
  "minimumParticipants",
  "maximumParticipants",
  "priceCents",
];

export function groupPriceMode(priceCents: number, mode?: GroupPriceMode) {
  return mode ?? (priceCents === 0 ? "free" : "paid");
}

function parseGroupPriceMode(value: unknown, cents: number) {
  if (value === undefined) return undefined;
  const mode = enumeration(value, GROUP_PRICE_MODES);
  if ((mode === "free" && cents !== 0) || (mode === "paid" && cents === 0))
    throw new GroupSessionResultError();
  return mode;
}

/** Validate before entering auth/database boundaries; never accept actor IDs or publication. */
export function parseGroupSessionCommand(
  value: unknown,
): GroupSessionCommand | null {
  try {
    const command = object(value, ["action", "args"]);
    if (command.action === "save-draft") {
      const r = object(command.args, draftKeys, [
        "sessionTypeId",
        "sessionTypeRevision",
        "recurrence",
        "audience",
        "priceMode",
      ]);
      const recurrence = parseGroupRecurrence(r.recurrence);
      if (r.recurrence !== undefined && r.recurrence !== null && !recurrence)
        return null;
      const priceCents = integer(r.priceCents);
      const priceMode = parseGroupPriceMode(r.priceMode, priceCents);
      const args: GroupDraftInput = {
        ...(priceMode ? { priceMode } : {}),
        ...(r.audience !== undefined
          ? { audience: enumeration(r.audience, GROUP_AUDIENCES) }
          : {}),
        ...(r.recurrence !== undefined ? { recurrence } : {}),
        ...(r.sessionTypeId !== undefined
          ? {
              sessionTypeId:
                r.sessionTypeId === null ? null : uuid(r.sessionTypeId),
              sessionTypeRevision:
                r.sessionTypeId === null
                  ? null
                  : integer(r.sessionTypeRevision),
            }
          : {}),
        id: uuid(r.id),
        expectedRevision:
          r.expectedRevision === null ? null : integer(r.expectedRevision, 1),
        title: text(r.title, 3, 120).trim(),
        description: text(r.description, 0, 2000).trim(),
        discipline: enumeration(r.discipline, COACH_DISCIPLINES),
        intendedLevel: text(r.intendedLevel, 1, 80).trim(),
        locationId: uuid(r.locationId),
        startsAt: time(r.startsAt),
        endsAt: time(r.endsAt),
        decisionDeadlineAt: time(r.decisionDeadlineAt),
        minimumParticipants: integer(r.minimumParticipants, 1, 100),
        maximumParticipants:
          r.maximumParticipants === null
            ? null
            : integer(r.maximumParticipants, 1, 100),
        priceCents,
      };
      if (
        args.title.length < 3 ||
        !args.intendedLevel ||
        (args.maximumParticipants !== null &&
          args.minimumParticipants > args.maximumParticipants) ||
        args.endsAt <= args.startsAt ||
        args.decisionDeadlineAt >= args.startsAt
      )
        return null;
      return { action: "save-draft", args };
    }
    if (
      [
        "join",
        "withdraw",
        "approve-registration",
        "decline-registration",
      ].includes(String(command.action))
    ) {
      const r = object(command.args, ["id", "registrationId"]);
      return {
        action: command.action as
          "join" | "withdraw" | "approve-registration" | "decline-registration",
        args: { id: uuid(r.id), registrationId: uuid(r.registrationId) },
      };
    }
    if (
      command.action === "detail" ||
      command.action === "confirm" ||
      command.action === "cancel"
    ) {
      const r = object(command.args, ["id"]);
      return { action: command.action, args: { id: uuid(r.id) } };
    }
    if (command.action === "delete-draft" || command.action === "publish") {
      const r = object(command.args, ["id", "expectedRevision"]);
      return {
        action: command.action,
        args: {
          id: uuid(r.id),
          expectedRevision: integer(r.expectedRevision, 1),
        },
      };
    }
    if (command.action === "roster") {
      const r = object(command.args, ["id"], ["after"]);
      return {
        action: "roster",
        args: { id: uuid(r.id), after: cursor(r.after) },
      };
    }
    if (command.action === "owner-list" || command.action === "registrations") {
      const r = object(command.args, [], ["after"]);
      return { action: command.action, args: { after: cursor(r.after) } };
    }
    return null;
  } catch {
    return null;
  }
}
export function parsePublicGroupQuery(value: unknown): PublicGroupQuery | null {
  try {
    const c = object(value, ["action", "args"]);
    if (c.action === "detail") {
      const r = object(c.args, ["slug"]);
      const slug = text(r.slug, 38, 38);
      return /^group-[a-f0-9]{32}$/.test(slug)
        ? { action: "detail", args: { slug } }
        : null;
    }
    if (c.action !== "list") return null;
    const r = object(
      c.args,
      [],
      ["discipline", "location", "after", "sessionTypeId", "week"],
    );
    const week = r.week;
    if (
      week !== undefined &&
      (typeof week !== "string" ||
        !validCalendarDate(week) ||
        new Date(week).getUTCDay() !== 1)
    )
      return null;
    return {
      action: "list",
      args: {
        ...(typeof week === "string" ? { week } : {}),
        ...(r.sessionTypeId ? { sessionTypeId: uuid(r.sessionTypeId) } : {}),
        discipline:
          r.discipline == null
            ? null
            : enumeration(r.discipline, COACH_DISCIPLINES),
        location:
          r.location === undefined ? "" : text(r.location, 0, 160).trim(),
        after: cursor(r.after),
      },
    };
  } catch {
    return null;
  }
}

export function parseGroupSeriesDates(
  value: unknown,
  limit = GROUP_SERIES_DAYS,
): readonly GroupSeriesOccurrence[] {
  if (!Array.isArray(value) || value.length > limit)
    throw new GroupSessionResultError();
  const slugs = new Set<string>();
  return value.map((entry) => {
    const occurrence = object(entry, ["slug", "startsAt", "endsAt"]);
    const slug = text(occurrence.slug, 38, 38);
    const startsAt = time(occurrence.startsAt);
    const endsAt = time(occurrence.endsAt);
    if (
      !/^group-[a-f0-9]{32}$/.test(slug) ||
      slugs.has(slug) ||
      Date.parse(endsAt) <= Date.parse(startsAt)
    )
      throw new GroupSessionResultError();
    slugs.add(slug);
    return { slug, startsAt, endsAt };
  });
}

export function parseGroupSession(value: unknown): GroupSession {
  const r = object(
    value,
    [
      "id",
      "slug",
      "title",
      "description",
      "discipline",
      "intendedLevel",
      "venue",
      "startsAt",
      "endsAt",
      "decisionDeadlineAt",
      "minimumParticipants",
      "maximumParticipants",
      "priceCents",
      "currency",
      "status",
      "displayStatus",
      "revision",
      "createdAt",
      "updatedAt",
      "publishedAt",
      "confirmedAt",
      "closedAt",
      "coach",
      "participantCount",
      "approvedParticipantCount",
      "canJoin",
      "canConfirm",
      "canCancel",
      "canEdit",
    ],
    [
      "sessionType",
      "seriesId",
      "recurrence",
      "seriesDates",
      "audience",
      "priceMode",
    ],
  );
  let seriesDates: GroupSession["seriesDates"];
  if (r.seriesDates !== undefined) {
    seriesDates = parseGroupSeriesDates(r.seriesDates, 7);
    if (!r.seriesId || !seriesDates.length) throw new GroupSessionResultError();
  }
  const recurrence = parseGroupRecurrence(r.recurrence);
  if (r.recurrence !== undefined && !recurrence)
    throw new GroupSessionResultError();
  const v = object(r.venue, [
    "id",
    "name",
    "label",
    "kind",
    "latitude",
    "longitude",
  ]);
  const c = object(r.coach, ["slug", "name", "trustKind"]);
  if (
    typeof v.latitude !== "number" ||
    !Number.isFinite(v.latitude) ||
    Math.abs(v.latitude) > 90 ||
    typeof v.longitude !== "number" ||
    !Number.isFinite(v.longitude) ||
    Math.abs(v.longitude) > 180
  )
    throw new GroupSessionResultError();
  const priceCents = integer(r.priceCents);
  const priceMode = parseGroupPriceMode(r.priceMode, priceCents);
  const result: GroupSession = {
    ...(priceMode ? { priceMode } : {}),
    ...(r.audience !== undefined
      ? { audience: enumeration(r.audience, GROUP_AUDIENCES) }
      : {}),
    ...(seriesDates ? { seriesDates } : {}),
    ...(r.seriesId !== undefined ? { seriesId: uuid(r.seriesId) } : {}),
    ...(recurrence ? { recurrence } : {}),
    id: uuid(r.id),
    slug: text(r.slug, 38, 38),
    title: text(r.title, 3, 120),
    description: text(r.description, 0, 2000),
    discipline: enumeration(r.discipline, COACH_DISCIPLINES),
    intendedLevel: text(r.intendedLevel, 1, 80),
    venue: Object.freeze({
      id: uuid(v.id),
      name: text(v.name, 2, 240),
      label: text(v.label, 2, 240),
      kind: enumeration(v.kind, ["gym", "independent"] as const),
      latitude: v.latitude,
      longitude: v.longitude,
    }),
    startsAt: time(r.startsAt),
    endsAt: time(r.endsAt),
    decisionDeadlineAt: time(r.decisionDeadlineAt),
    minimumParticipants: integer(r.minimumParticipants, 1, 100),
    maximumParticipants:
      r.maximumParticipants === null
        ? null
        : integer(r.maximumParticipants, 1, 100),
    priceCents,
    currency: enumeration(r.currency, ["EUR"] as const),
    status: enumeration(r.status, GROUP_SESSION_STATUSES),
    displayStatus: enumeration(r.displayStatus, [
      ...GROUP_SESSION_STATUSES,
      "ended",
    ] as const),
    revision: integer(r.revision, 1),
    createdAt: time(r.createdAt),
    updatedAt: time(r.updatedAt),
    publishedAt: nullableTime(r.publishedAt),
    confirmedAt: nullableTime(r.confirmedAt),
    closedAt: nullableTime(r.closedAt),
    coach: Object.freeze({
      slug: text(c.slug, 1, 160),
      name: text(c.name, 2, 80),
      trustKind:
        c.trustKind === null
          ? null
          : enumeration(c.trustKind, ["verified", "demo"] as const),
    }),
    ...(r.sessionType !== undefined
      ? {
          sessionType:
            r.sessionType === null
              ? null
              : parseSessionTypes([r.sessionType])[0],
        }
      : {}),
    participantCount: integer(r.participantCount),
    approvedParticipantCount: integer(r.approvedParticipantCount),
    canJoin: bool(r.canJoin),
    canConfirm: bool(r.canConfirm),
    canCancel: bool(r.canCancel),
    canEdit: bool(r.canEdit),
  };
  if (
    result.slug !== "group-" + result.id.replaceAll("-", "") ||
    (result.maximumParticipants !== null &&
      (result.minimumParticipants > result.maximumParticipants ||
        result.participantCount > result.maximumParticipants)) ||
    result.approvedParticipantCount > result.participantCount ||
    result.endsAt <= result.startsAt ||
    result.decisionDeadlineAt >= result.startsAt ||
    (result.displayStatus === "ended" && result.status !== "confirmed")
  )
    throw new GroupSessionResultError();
  return Object.freeze(result);
}
function registration(value: unknown): GroupRegistration {
  const r = object(value, [
    "id",
    "status",
    "createdAt",
    "resolvedAt",
    "canWithdraw",
    "decidedAt",
  ]);
  return Object.freeze({
    id: uuid(r.id),
    status: enumeration(r.status, GROUP_REGISTRATION_STATUSES),
    createdAt: time(r.createdAt),
    resolvedAt: nullableTime(r.resolvedAt),
    canWithdraw: bool(r.canWithdraw),
    decidedAt: nullableTime(r.decidedAt),
  });
}
function participation(value: unknown): GroupParticipation {
  const r = object(value, ["session", "registration"]);
  return Object.freeze({
    session: parseGroupSession(r.session),
    registration: registration(r.registration),
  });
}
function roster(value: unknown): GroupRosterItem {
  const r = object(value, [
    "id",
    "name",
    "initials",
    "status",
    "createdAt",
    "resolvedAt",
    "decidedAt",
    "canDecide",
  ]);
  return Object.freeze({
    id: uuid(r.id),
    name: text(r.name, 2, 80),
    initials: text(r.initials, 1, 4),
    status: enumeration(r.status, GROUP_REGISTRATION_STATUSES),
    createdAt: time(r.createdAt),
    resolvedAt: nullableTime(r.resolvedAt),
    decidedAt: nullableTime(r.decidedAt),
    canDecide: bool(r.canDecide),
  });
}
function page<T>(
  value: unknown,
  limit: number,
  parse: (item: unknown) => T,
): GroupPage<T> {
  const r = object(value, ["items", "nextCursor"]);
  if (
    !Array.isArray(r.items) ||
    r.items.length > limit ||
    (r.nextCursor !== null && r.items.length !== limit)
  )
    throw new GroupSessionResultError();
  return Object.freeze({
    items: Object.freeze(r.items.map(parse)),
    nextCursor: cursor(r.nextCursor),
  });
}
export function parseGroupSessionResult<A extends keyof GroupResultMap>(
  action: A,
  value: unknown,
): GroupResultMap[A] {
  let result: GroupResultMap[keyof GroupResultMap];
  if (action === "publish") {
    const r = object(value, ["outcome", "reason", "session"]);
    const outcome = enumeration(r.outcome, [
      "published",
      "changed",
      "conflict",
      "unavailable",
    ] as const);
    const reason =
      r.reason === null
        ? null
        : enumeration(r.reason, [
            "draft-changed",
            "venue-changed",
            "schedule-conflict",
            "unavailable",
          ] as const);
    if (
      (outcome === "published" && reason !== null) ||
      (outcome === "changed" &&
        reason !== "draft-changed" &&
        reason !== "venue-changed") ||
      (outcome === "conflict" && reason !== "schedule-conflict") ||
      (outcome === "unavailable" && reason !== "unavailable")
    )
      throw new GroupSessionResultError();
    result = Object.freeze({
      outcome,
      reason,
      session: parseGroupSession(r.session),
    });
  } else if (action === "public-list" || action === "owner-list")
    result = page(value, 20, parseGroupSession);
  else if (action === "registrations") result = page(value, 20, participation);
  else if (action === "roster") result = page(value, 50, roster);
  else if (action === "detail") {
    const r = object(value, ["session", "registration"]);
    result = Object.freeze({
      session: parseGroupSession(r.session),
      registration:
        r.registration === null ? null : registration(r.registration),
    });
  } else if (action === "public-detail") {
    const r = object(value, ["session"]);
    result = Object.freeze({
      session: r.session === null ? null : parseGroupSession(r.session),
    });
  } else {
    const r = object(value, ["outcome"], ["session", "registration"]);
    const outcome = enumeration(r.outcome, [
      "saved",
      "deleted",
      "joined",
      "withdrawn",
      "confirmed",
      "cancelled",
      "approved",
      "declined",
      "unavailable",
    ] as const);
    if (outcome === "deleted") {
      object(value, ["outcome"]);
      result = Object.freeze({ outcome });
    } else {
      const session = parseGroupSession(r.session);
      if (
        [
          "join",
          "withdraw",
          "approve-registration",
          "decline-registration",
        ].includes(action)
      ) {
        object(value, ["outcome", "session", "registration"]);
        result = Object.freeze({
          outcome,
          session,
          registration:
            r.registration === null ? null : registration(r.registration),
        });
      } else {
        object(value, ["outcome", "session"]);
        result = Object.freeze({ outcome, session });
      }
    }
  }
  return result as GroupResultMap[A];
}
