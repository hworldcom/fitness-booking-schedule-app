import { berlinLocalInstant } from "@/domain/berlin-time";
import {
  parseGroupSessionCommand,
  type GroupCursor,
} from "@/domain/group-sessions";
import {
  groupOccurrenceDates,
  parseGroupRecurrence,
} from "@/domain/group-recurrence";
import type { EventSearch, OwnerMutation } from "@/events/contracts";

export const DRAFT_FIELDS = [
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
  "price",
] as const;

const RECURRENCE_FIELDS = [
  "recurrenceMode",
  "recurrenceWeekdays",
  "recurrenceUntil",
  "recurrenceLead",
] as const;
export type DraftValues = Record<(typeof DRAFT_FIELDS)[number], string> &
  Partial<
    Record<
      (typeof RECURRENCE_FIELDS)[number] | "audience" | "priceMode",
      string
    >
  >;

export type DraftFormState = {
  issue: string | null;
  values?: DraftValues;
  revision?: number;
  pending?: Record<string, string>;
  photoRevision?: number;
};

export function ownerEventId(value: string) {
  const command = parseGroupSessionCommand({
    action: "detail",
    args: { id: value },
  });
  return command?.action === "detail" ? command.args.id.toLowerCase() : null;
}

export function coachEventHref(id: string) {
  return `/coach/events/${id}`;
}

export function ownerPageCursor(
  search: EventSearch,
  detail = false,
): GroupCursor | null | false {
  if (
    Object.keys(search).some(
      (key) =>
        ![
          "afterAt",
          "afterId",
          ...(detail ? ["issue", "published"] : []),
        ].includes(key),
    ) ||
    Object.values(search).some(Array.isArray)
  )
    return false;
  if (search.afterAt === undefined && search.afterId === undefined) return null;
  const parsed = parseGroupSessionCommand({
    action: "owner-list",
    args: { after: { at: search.afterAt, id: search.afterId } },
  });
  return parsed?.action === "owner-list" ? (parsed.args.after ?? null) : false;
}

export function ownerPageHref(href: string, after: GroupCursor) {
  return `${href}?${new URLSearchParams({ afterAt: after.at, afterId: after.id })}`;
}

export function euroCents(value: string): number | null {
  if (!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value)) return null;
  const [euros, fraction = ""] = value.split(".");
  const cents = Number(euros) * 100 + Number(fraction.padEnd(2, "0"));
  return cents <= 2147483647 ? cents : null;
}

type ClassScheduleValues = Pick<
  DraftValues,
  | "startsAt"
  | "recurrenceMode"
  | "recurrenceWeekdays"
  | "recurrenceUntil"
  | "recurrenceLead"
>;

export function classScheduleRecurrence(values: ClassScheduleValues) {
  const firstDate = values.startsAt.slice(0, 10);
  const single = values.recurrenceMode === "single";
  if (!single && values.recurrenceMode !== "weekly") return null;
  return parseGroupRecurrence({
    weekdays: single
      ? [new Date(`${firstDate}T00:00:00Z`).getUTCDay() || 7]
      : values.recurrenceWeekdays?.split(",").map(Number),
    until: single ? firstDate : values.recurrenceUntil,
    deadlineHours: Number(values.recurrenceLead),
  });
}

export function submittedDraftValues(form: FormData): DraftValues {
  return Object.fromEntries(
    [
      ...DRAFT_FIELDS,
      ...[
        ...RECURRENCE_FIELDS,
        "audience" as const,
        "priceMode" as const,
      ].filter((key) => form.has(key)),
    ].map((key) => [
      key,
      typeof form.get(key) === "string"
        ? String(form.get(key)).slice(0, key === "description" ? 2000 : 240)
        : "",
    ]),
  ) as DraftValues;
}

export function parseOwnerForm(
  form: FormData,
): { command: OwnerMutation; scope: string } | null {
  const intent = form.get("intent");
  if (
    typeof intent !== "string" ||
    ![
      "save-draft",
      "publish",
      "confirm",
      "cancel",
      "delete-draft",
      "approve-registration",
      "decline-registration",
    ].includes(intent)
  )
    return null;
  const typeKeys =
    intent === "save-draft" && form.has("sessionTypeId")
      ? ["sessionTypeId", "sessionTypeRevision"]
      : [];
  const recurrenceMode = form.get("recurrenceMode");
  if (
    recurrenceMode !== null &&
    recurrenceMode !== "once" &&
    recurrenceMode !== "single" &&
    recurrenceMode !== "weekly"
  )
    return null;
  const recurrenceKeys =
    intent === "save-draft" && recurrenceMode === "weekly"
      ? RECURRENCE_FIELDS
      : intent === "save-draft" && recurrenceMode === "single"
        ? ["recurrenceMode", "recurrenceLead"]
        : intent === "save-draft" && recurrenceMode === "once"
          ? ["recurrenceMode"]
          : [];
  const audience = form.get("audience");
  if (
    audience !== null &&
    (intent !== "save-draft" ||
      (audience !== "everyone" && audience !== "community"))
  )
    return null;
  const keys = [
    ...(audience !== null ? ["audience"] : []),
    ...typeKeys,
    ...recurrenceKeys,
    "intent",
    "sessionId",
    "actorScope",
    ...(intent === "save-draft"
      ? [
          "revision",
          ...DRAFT_FIELDS,
          ...(form.has("priceMode") ? ["priceMode"] : []),
        ]
      : intent === "publish" || intent === "delete-draft"
        ? ["revision", "acknowledge"]
        : intent === "approve-registration" || intent === "decline-registration"
          ? ["registrationId", "acknowledge"]
          : ["acknowledge"]),
  ];
  if (
    keys.some(
      (key) =>
        form.getAll(key).length !== 1 || typeof form.get(key) !== "string",
    ) ||
    [...form.keys()].some(
      (key) => !keys.includes(key) && !key.startsWith("$ACTION_"),
    )
  )
    return null;
  const scope = String(form.get("actorScope"));
  if (!/^[a-f0-9:-]{100,160}$/i.test(scope)) return null;
  const id = ownerEventId(String(form.get("sessionId")));
  if (!id) return null;
  let args: unknown;
  if (intent === "save-draft") {
    const values = submittedDraftValues(form);
    // Validate original lengths, never silently save truncated form data.
    if (DRAFT_FIELDS.some((key) => form.get(key) !== values[key])) return null;
    if (
      recurrenceKeys.some(
        (key) => form.get(key) !== values[key as keyof DraftValues],
      )
    )
      return null;
    const isClass = recurrenceMode === "single" || recurrenceMode === "weekly";
    const recurrence = isClass ? classScheduleRecurrence(values) : null;
    if (isClass && !recurrence) return null;
    const requestedFirstDate = values.startsAt.slice(0, 10);
    const first = recurrence
      ? groupOccurrenceDates(requestedFirstDate, recurrence)[0]
      : null;
    if (
      recurrence &&
      (!first || values.endsAt.slice(0, 10) !== requestedFirstDate)
    )
      return null;
    const startsAt = berlinLocalInstant(
        first ? first + values.startsAt.slice(10) : values.startsAt,
      ),
      endsAt = berlinLocalInstant(
        first ? first + values.endsAt.slice(10) : values.endsAt,
      ),
      decisionDeadlineAt =
        recurrence && startsAt
          ? new Date(
              Date.parse(startsAt) - recurrence.deadlineHours * 3_600_000,
            ).toISOString()
          : berlinLocalInstant(values.decisionDeadlineAt);
    const priceCents = euroCents(values.price);
    const unlimited = values.maximumParticipants === "unlimited";
    if (
      !startsAt ||
      !endsAt ||
      !decisionDeadlineAt ||
      priceCents === null ||
      !/^\d{1,3}$/.test(values.minimumParticipants) ||
      (!unlimited && !/^\d{1,3}$/.test(values.maximumParticipants))
    )
      return null;
    const revision = form.get("revision");
    if (revision !== "" && !/^[1-9]\d{0,9}$/.test(String(revision)))
      return null;
    args = {
      id,
      ...(audience !== null ? { audience } : {}),
      ...(recurrenceMode !== null ? { recurrence } : {}),
      ...(typeKeys.length
        ? {
            sessionTypeId: form.get("sessionTypeId") || null,
            sessionTypeRevision:
              form.get("sessionTypeRevision") === ""
                ? null
                : Number(form.get("sessionTypeRevision")),
          }
        : {}),
      expectedRevision: revision === "" ? null : Number(revision),
      title: values.title,
      description: values.description,
      discipline: values.discipline,
      intendedLevel: values.intendedLevel,
      locationId: values.locationId,
      startsAt,
      endsAt,
      decisionDeadlineAt,
      minimumParticipants: Number(values.minimumParticipants),
      maximumParticipants: unlimited
        ? null
        : Number(values.maximumParticipants),
      priceCents,
      ...(form.has("priceMode") ? { priceMode: form.get("priceMode") } : {}),
    };
  } else {
    if (form.get("acknowledge") !== "yes") return null;
    args =
      intent === "publish" || intent === "delete-draft"
        ? { id, expectedRevision: Number(form.get("revision")) }
        : intent === "approve-registration" || intent === "decline-registration"
          ? { id, registrationId: form.get("registrationId") }
          : { id };
  }
  const command = parseGroupSessionCommand({ action: intent, args });
  return command &&
    [
      "save-draft",
      "publish",
      "confirm",
      "cancel",
      "delete-draft",
      "approve-registration",
      "decline-registration",
    ].includes(command.action)
    ? { command: command as OwnerMutation, scope }
    : null;
}
