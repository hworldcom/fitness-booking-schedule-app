import {
  isAvailabilityDate,
  type EffectiveAvailabilityCommand,
} from "@/domain/effective-availability";

export const MAX_OVERRIDE_DATES = 31;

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
      (d.mode !== "custom" &&
        d.mode !== "unavailable" &&
        d.mode !== "weekly") ||
      !hoursValid(d.hours, false) ||
      !Array.isArray(d.hours) ||
      (d.mode === "custom" ? d.hours.length === 0 : d.hours.length !== 0)
    )
      return null;
    dates.add(d.date);
  }
  return value as EffectiveAvailabilityCommand;
}
