import type { GroupSeriesOccurrence } from "@/domain/group-sessions";

const dateKey = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dateLabel = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin",
  weekday: "short",
  day: "numeric",
  month: "short",
});

export function eventSeriesDays(
  current: GroupSeriesOccurrence,
  dates: readonly GroupSeriesOccurrence[],
) {
  const occurrences = dates
    .filter((date) => date.slug !== current.slug)
    .concat(current)
    .sort(
      (a, b) =>
        Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
        a.slug.localeCompare(b.slug),
    );
  const days = Array.from(
    Map.groupBy(occurrences, (occurrence) =>
      dateKey.format(new Date(occurrence.startsAt)),
    ),
    ([date, slots]) => ({
      date,
      label: dateLabel.format(new Date(slots[0].startsAt)),
      occurrences: slots,
    }),
  );
  return {
    days,
    currentDay: days.find(
      (day) => day.date === dateKey.format(new Date(current.startsAt)),
    )!,
  };
}
