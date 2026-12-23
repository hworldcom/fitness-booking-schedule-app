import { addCalendarDays } from "@/domain/coach-calendar";
import type { EventSearch } from "@/events/contracts";
import { parseEventDirectory } from "@/events/parsers";
import { exploreFilters, exploreHref, explorePaths } from "./contracts";

export function legacyEventsHref(search: EventSearch, today: string) {
  const { discipline, location, sessionType, week, view } = search;
  const directory = parseEventDirectory({
    discipline,
    location,
    sessionType,
    week,
    view,
  });
  if (!directory) return explorePaths.activities;

  const { filters, explicitView } = directory;
  if (
    !filters.discipline &&
    !filters.location &&
    !filters.sessionTypeId &&
    !filters.week &&
    !explicitView
  )
    return explorePaths.activities;

  const monday = filters.week;
  return exploreHref(
    "activities",
    exploreFilters(
      {
        area: filters.location,
        category: filters.discipline ?? undefined,
        layout: directory.view === "map" ? "map" : undefined,
        date: monday
          ? Array.from({ length: 7 }, (_, index) =>
              addCalendarDays(monday, index),
            )
          : undefined,
        sessionType: filters.sessionTypeId ?? undefined,
        format: filters.sessionTypeId ? undefined : ["group", "event"],
      },
      "activities",
      today,
    ),
  );
}
