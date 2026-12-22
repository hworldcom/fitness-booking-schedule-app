import { addCalendarDays, calendarDate, calendarDates } from "./coach-calendar";
import { validCalendarDate } from "./group-recurrence";
import type { GymClass } from "./gym-workspace";

const daysPerWeek = 7;
const weekMilliseconds = daysPerWeek * 24 * 60 * 60 * 1000;

export function gymClassCalendar<T extends GymClass>(
  classes: readonly T[],
  requestedDate: string | string[] | undefined,
  today: string,
) {
  const classesByDate = new Map<string, T[]>();
  for (const item of classes) {
    const date = calendarDate(item.startsAt);
    if (date < today) continue;
    const day = classesByDate.get(date) ?? [];
    day.push(item);
    classesByDate.set(date, day);
  }
  const availableDates = [...classesByDate.keys()].sort();
  const weekStart = (date: string) =>
    addCalendarDays(
      today,
      daysPerWeek *
        Math.floor((Date.parse(date) - Date.parse(today)) / weekMilliseconds),
    );
  const lastClassDate = availableDates.at(-1) ?? today;
  const lastWeekEnd = addCalendarDays(
    weekStart(lastClassDate),
    daysPerWeek - 1,
  );
  const date =
    typeof requestedDate === "string" &&
    validCalendarDate(requestedDate) &&
    requestedDate >= today &&
    requestedDate <= lastWeekEnd
      ? requestedDate
      : (availableDates[0] ?? today);
  const firstDay = weekStart(date);
  const lastDay = addCalendarDays(firstDay, daysPerWeek - 1);
  const dateInWeek = (start: string) => {
    const end = addCalendarDays(start, daysPerWeek - 1);
    return (
      availableDates.find(
        (available) => available >= start && available <= end,
      ) ?? start
    );
  };
  return {
    date,
    firstDay,
    lastDay,
    days: calendarDates(firstDay, lastDay).map((day) => ({
      date: day,
      count: classesByDate.get(day)?.length ?? 0,
    })),
    previous:
      firstDay > today
        ? dateInWeek(addCalendarDays(firstDay, -daysPerWeek))
        : null,
    next:
      lastClassDate > lastDay
        ? dateInWeek(addCalendarDays(firstDay, daysPerWeek))
        : null,
    classes: classesByDate.get(date) ?? [],
  };
}
