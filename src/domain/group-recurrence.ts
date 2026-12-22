export type GroupRecurrence = Readonly<{
  weekdays: readonly number[];
  until: string;
  deadlineHours: number;
}>;

export const GROUP_SERIES_DAYS = 84;
export const GROUP_DEADLINE_HOURS = [1, 6, 24, 48] as const;
const day = 86_400_000;

export function validCalendarDate(value: string) {
  const millis = Date.parse(`${value}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(millis) &&
    new Date(millis).toISOString().slice(0, 10) === value
  );
}

export function berlinWeekStart(now = new Date(), offset = 0) {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const start = new Date(`${date}T00:00:00Z`);
  return new Date(
    start.getTime() + (7 * offset - ((start.getUTCDay() + 6) % 7)) * day,
  )
    .toISOString()
    .slice(0, 10);
}

export function parseGroupRecurrence(value: unknown): GroupRecurrence | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const fields = value as Record<string, unknown>;
  if (Object.keys(fields).sort().join() !== "deadlineHours,until,weekdays")
    return null;
  const { weekdays, until, deadlineHours } = fields;
  if (
    !Array.isArray(weekdays) ||
    weekdays.length < 1 ||
    weekdays.length > 7 ||
    weekdays.some(
      (value, index) =>
        !Number.isInteger(value) ||
        value < 1 ||
        value > 7 ||
        (index > 0 && value <= weekdays[index - 1]),
    ) ||
    typeof until !== "string" ||
    !validCalendarDate(until) ||
    !GROUP_DEADLINE_HOURS.some((value) => value === deadlineHours)
  )
    return null;
  return {
    weekdays: weekdays as number[],
    until,
    deadlineHours: Number(deadlineHours),
  };
}

export function groupOccurrenceDates(
  firstDate: string,
  recurrence: GroupRecurrence,
) {
  if (!validCalendarDate(firstDate)) return [];
  const start = Date.parse(firstDate);
  const end = Date.parse(recurrence.until);
  const span = (end - start) / day;
  if (!Number.isInteger(span) || span < 0 || span >= GROUP_SERIES_DAYS)
    return [];
  return Array.from(
    { length: span + 1 },
    (_, index) => new Date(start + index * day),
  )
    .filter((date) => recurrence.weekdays.includes(date.getUTCDay() || 7))
    .map((date) => date.toISOString().slice(0, 10));
}

export function sameGroupRecurrence(
  left: GroupRecurrence | null | undefined,
  right: GroupRecurrence | null | undefined,
) {
  if (!left || !right) return !left && !right;
  return (
    left.until === right.until &&
    left.deadlineHours === right.deadlineHours &&
    left.weekdays.join() === right.weekdays.join()
  );
}
