import {
  parsePublicGroupQuery,
  type PublicGroupQuery,
} from "@/domain/group-sessions";
import type { EventFilters, EventSearch } from "./contracts";

// Keep repeated parameters visible to the directory's ambiguity checks.
export function eventSearchParams(params: URLSearchParams): EventSearch {
  const search: EventSearch = Object.create(null);
  for (const [key, value] of params) {
    const previous = search[key];
    if (previous === undefined) search[key] = value;
    else if (Array.isArray(previous)) previous.push(value);
    else search[key] = [previous, value];
  }
  return search;
}

export function parseEventFilters(search: EventSearch): EventFilters | null {
  if (
    Object.keys(search).some(
      (key) =>
        ![
          "discipline",
          "location",
          "afterAt",
          "afterId",
          "sessionType",
          "week",
        ].includes(key),
    ) ||
    Object.values(search).some((value) => Array.isArray(value))
  )
    return null;
  const hasCursor =
    search.afterAt !== undefined || search.afterId !== undefined;
  const query = parsePublicGroupQuery({
    action: "list",
    args: {
      ...(search.sessionType ? { sessionTypeId: search.sessionType } : {}),
      ...(search.week ? { week: search.week } : {}),
      discipline: search.discipline || null,
      location: search.location ?? "",
      after: hasCursor ? { at: search.afterAt, id: search.afterId } : null,
    },
  });
  return query?.action === "list"
    ? {
        ...(query.args.week ? { week: query.args.week } : {}),
        ...(query.args.sessionTypeId
          ? { sessionTypeId: query.args.sessionTypeId }
          : {}),
        discipline: query.args.discipline ?? null,
        location: query.args.location ?? "",
        after: query.args.after ?? null,
      }
    : null;
}

export function eventListQuery(filters: EventFilters): PublicGroupQuery {
  return { action: "list", args: filters };
}

// Older API clients use this exact key to group pages of the same search.
export function eventQueryKey(filters: EventFilters) {
  const params = new URLSearchParams();
  if (filters.sessionTypeId) params.set("sessionType", filters.sessionTypeId);
  if (filters.discipline) params.set("discipline", filters.discipline);
  if (filters.location) params.set("location", filters.location);
  if (filters.week) params.set("week", filters.week);
  return `/events${params.size ? `?${params}` : ""}`;
}
