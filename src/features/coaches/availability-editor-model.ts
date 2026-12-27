import { COACH_AVAILABILITY_HREF } from "@/domain/coach-workspace";
import { calendarDates } from "@/domain/coach-calendar";
import type {
  CoachAvailabilityIsoWeekday,
  CoachAvailabilityRuleInput,
} from "@/domain/coaches";
import type { AvailabilityEditorData } from "@/availability/contracts";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import type { AuthSessionSnapshot } from "@/auth/contracts";
import {
  collapseAvailabilityHours,
  expandAvailabilityRanges,
  isAvailabilityDate,
  type AvailabilityHour,
  type AvailabilityDate,
  type EffectiveAvailabilityCommand,
  type EffectiveAvailabilityPolicy,
} from "@/domain/effective-availability";

export const AVAILABILITY_DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
export type AvailabilityRange = Readonly<{
  id: string;
  startTime: string;
  endTime: string;
  locationId: string;
  locationUpdatedAt: string;
}>;
export type WeeklyRangeDraft = readonly (readonly AvailabilityRange[])[];
export type DateOverrideRange = Omit<AvailabilityDate, "date"> &
  Readonly<{ from: string; through: string }>;
export const MAX_OVERRIDE_DATES = 31;

export function availabilityDatesInRange(from: string, through: string) {
  if (
    !isAvailabilityDate(from) ||
    !isAvailabilityDate(through) ||
    through < from
  )
    throw new Error("Choose a valid date or date range.");
  const days = (Date.parse(through) - Date.parse(from)) / 86_400_000 + 1;
  if (days > MAX_OVERRIDE_DATES)
    throw new Error("You can save up to 31 override dates at once.");
  return calendarDates(from, through);
}

export function expandDateOverrideRanges(
  ranges: readonly DateOverrideRange[],
  today: string,
): readonly AvailabilityDate[] {
  const dates = new Map<string, AvailabilityDate>();
  for (const { from, through, mode, hours } of ranges) {
    if (from < today) throw new Error("Choose dates from today onwards.");
    for (const date of availabilityDatesInRange(from, through)) {
      if (dates.has(date))
        throw new Error("This range overlaps dates you’ve already added.");
      dates.set(date, { date, mode, hours });
    }
    if (dates.size > MAX_OVERRIDE_DATES)
      throw new Error("You can save up to 31 override dates at once.");
  }
  return [...dates.values()].sort((a, b) => a.date.localeCompare(b.date));
}
export function availabilityActorAccess(
  session: AuthSessionSnapshot,
  actor: ActorSnapshot,
  data: Pick<AvailabilityEditorData, "scope" | "actorIdentity">,
): "allowed" | "pending" | "denied" {
  if (session.status === "unavailable") return "pending";
  if (
    session.status !== "signed-in" ||
    session.subject !== data.scope.split(":")[0]
  )
    return "denied";
  if (actor.status === "unavailable") return "pending";
  return actor.status === "authorized" &&
    [actor.profile.slug, actor.demoRun.slug, actor.role].join(":") ===
      data.actorIdentity &&
    ["approved", "demo"].includes(actor.coachAccessStatus)
    ? "allowed"
    : "denied";
}
export function availabilityMonth(date: string) {
  const [year, month] = date.split("-").map(Number);
  const at = new Date(Date.UTC(year, month - 1, 1, 12));
  return {
    from: `${date.slice(0, 7)}-01`,
    through: new Date(Date.UTC(year, month, 0, 12)).toISOString().slice(0, 10),
    previous: new Date(Date.UTC(year, month - 2, 1, 12))
      .toISOString()
      .slice(0, 10),
    next: new Date(Date.UTC(year, month, 1, 12)).toISOString().slice(0, 10),
    label: new Intl.DateTimeFormat("en-GB", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(at),
  };
}
export function availabilityHref(date: string) {
  return `${COACH_AVAILABILITY_HREF}&date=${date}`;
}
export function rangesFromHours(
  hours: readonly AvailabilityHour[],
): readonly AvailabilityRange[] {
  return collapseAvailabilityHours(hours).map((range) => ({
    ...range,
    id: `${range.startTime}:${range.locationId}`,
  }));
}
export function weeklyRanges(
  hours: readonly CoachAvailabilityRuleInput[],
): WeeklyRangeDraft {
  return AVAILABILITY_DAYS.map((_, i) =>
    rangesFromHours(hours.filter((h) => h.isoWeekday === i + 1)),
  );
}
export function weeklyHours(
  draft: WeeklyRangeDraft,
): readonly CoachAvailabilityRuleInput[] {
  return draft.flatMap((ranges, i) =>
    expandAvailabilityRanges(ranges).map((h) => ({
      ...h,
      isoWeekday: (i + 1) as CoachAvailabilityIsoWeekday,
    })),
  );
}
export function copyAvailabilityDay(
  draft: WeeklyRangeDraft,
  source: number,
  targets: readonly number[],
): WeeklyRangeDraft {
  return draft.map((day, i) =>
    targets.includes(i) && i !== source
      ? draft[source].map((r) => ({ ...r, id: `${i}:${r.id}` }))
      : day,
  );
}
export function applyAvailabilityCommand(
  policy: EffectiveAvailabilityPolicy,
  command: EffectiveAvailabilityCommand,
  revision: number,
): EffectiveAvailabilityPolicy {
  const weeklyHours =
    command.kind === "dates" ? policy.weeklyHours : command.hours;
  if (command.kind === "weekly")
    return { ...policy, revision, weeklyHours };
  const dates = new Map(policy.dates.map((d) => [d.date, d]));
  for (const date of command.dates) {
    if (date.mode === "weekly") dates.delete(date.date);
    else dates.set(date.date, date);
  }
  return {
    ...policy,
    revision,
    weeklyHours,
    dates: [...dates.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function hoursValid(value: unknown, weekly: boolean): boolean {
  if (!Array.isArray(value) || value.length > (weekly ? 161 : 23)) return false;
  const seen = new Set<string>();
  return value.every((h) => {
    if (
      !object(h) ||
      Object.keys(h).some(
        (k) =>
          ![
            "locationId",
            "locationUpdatedAt",
            "localStartTime",
            ...(weekly ? ["isoWeekday"] : []),
          ].includes(k),
      ) ||
      !uuid(h.locationId) ||
      typeof h.locationUpdatedAt !== "string" ||
      h.locationUpdatedAt.length > 40 ||
      !Number.isFinite(Date.parse(h.locationUpdatedAt)) ||
      typeof h.localStartTime !== "string" ||
      !/^(?:[01]\d|2[0-2]):00$/.test(h.localStartTime) ||
      (weekly &&
        (!Number.isInteger(h.isoWeekday) ||
          Number(h.isoWeekday) < 1 ||
          Number(h.isoWeekday) > 7))
    )
      return false;
    const key = `${weekly ? h.isoWeekday : ""}|${h.localStartTime}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
/** Treat Server Action arguments as untrusted; SQL rechecks current authority. */
export function parseAvailabilityCommand(
  value: unknown,
): EffectiveAvailabilityCommand | null {
  if (
    !object(value) ||
    (value.kind !== "weekly" &&
      value.kind !== "dates" &&
      value.kind !== "combined") ||
    !uuid(value.operationId) ||
    !Number.isInteger(value.expectedRevision) ||
    Number(value.expectedRevision) < 0 ||
    Number(value.expectedRevision) > 999999999
  )
    return null;
  const includesWeek = value.kind !== "dates";
  const includesDates = value.kind !== "weekly";
  if (
    Object.keys(value).some(
      (key) =>
        !["kind", "operationId", "expectedRevision"].includes(key) &&
        !(includesWeek && key === "hours") &&
        !(includesDates && key === "dates"),
    ) ||
    (includesWeek && !hoursValid(value.hours, true))
  )
    return null;
  if (!includesDates) return value as EffectiveAvailabilityCommand;
  if (
    !Array.isArray(value.dates) ||
    value.dates.length < 1 ||
    value.dates.length > MAX_OVERRIDE_DATES
  )
    return null;
  const dates = new Set<string>();
  for (const d of value.dates) {
    if (
      !object(d) ||
      Object.keys(d).some((k) => !["date", "mode", "hours"].includes(k)) ||
      typeof d.date !== "string" ||
      !isAvailabilityDate(d.date) ||
      dates.has(d.date) ||
      (d.mode !== "custom" && d.mode !== "unavailable" && d.mode !== "weekly") ||
      !hoursValid(d.hours, false) ||
      !Array.isArray(d.hours) ||
      (d.mode === "custom" ? d.hours.length === 0 : d.hours.length !== 0)
    )
      return null;
    dates.add(d.date);
  }
  return value as EffectiveAvailabilityCommand;
}
