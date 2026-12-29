import { addCalendarDays, calendarDate } from "@/domain/coach-calendar";
import {
  COACH_DISCIPLINES,
  COACH_DIRECTORY_QUERY_LIMIT,
  type CoachDiscipline,
} from "@/domain/coaches";
import type { GroupPriceMode, GroupSession } from "@/domain/group-sessions";
import { validCalendarDate } from "@/domain/group-recurrence";
import type { LocationMapPoint } from "@/location/contracts";
import { marketplaceDiscipline } from "@/domain/coach-discipline-search";
import { isCanonicalUuid } from "@/domain/coach-bookings";

export const explorePaths = {
  activities: "/explore",
  communities: "/explore/communities",
} as const;
export const discoveryExplorePaths = {
  ...explorePaths,
  activities: "/",
} as const;
export const exploreGroupActivitiesHref = "/explore?format=group&format=event";
export const exploreFormats = {
  private: "Private classes",
  group: "Group classes",
  event: "Events",
} as const;
export const exploreHosts = {
  all: "All",
  coach: "Coaches",
  gym: "Gyms",
} as const;
export const explorePriceCap = 100;
export const exploreDateLimit = 14;
export const exploreCalendarDays = 84;
export const exploreListPageSize = 25;

export type ExploreSection = keyof typeof explorePaths;
export type ExplorePaths = Readonly<Record<ExploreSection, string>>;
export type ExploreFormat = keyof typeof exploreFormats;
export type ExploreHost = keyof typeof exploreHosts;
export type ExploreQuery = Record<string, string | string[] | undefined>;

export type ExploreFilters = Readonly<{
  query: string;
  area: string;
  layout: "cards" | "map";
  dates: readonly string[];
  categories: readonly CoachDiscipline[];
  formats: readonly ExploreFormat[];
  sessionTypeId: string | null;
  host: ExploreHost;
  min: number;
  max: number;
  limit: number;
}>;

type ExploreItemBase = Readonly<{
  id: string;
  title: string;
  description: string;
  href: string;
  cover: string | null;
  point: LocationMapPoint;
  categories: readonly CoachDiscipline[];
  place: string;
}>;

export type ExploreDate = Readonly<{
  date: string;
  href: string;
  startsAt?: string;
}>;
export type ExploreActivity = ExploreItemBase &
  Readonly<{
    kind: ExploreFormat;
    organizer: { name: string; avatar: string | null; href: string };
    priceCents: number | null;
    priceMode?: GroupPriceMode;
    dates: readonly ExploreDate[];
  }>;
export type ExploreCommunity = ExploreItemBase &
  Readonly<{ kind: "coach" | "gym" }>;
export type ExploreItem = ExploreActivity | ExploreCommunity;
export type ExploreResults = Readonly<{
  items: readonly ExploreItem[];
  hasMore: boolean;
  unavailable: boolean;
  privateDatesLimited?: boolean;
}>;

const legacyKeys = [
  "q",
  "discipline",
  "location",
  "service",
  "session",
  "saved",
  "view",
];
const values = (value: string | string[] | undefined): readonly string[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value];
const clean = (value: string | string[] | undefined, limit: number) =>
  (values(value)[0] ?? "").trim().replace(/\s+/gu, " ").slice(0, limit);

function boundedNumber(
  value: string | string[] | undefined,
  fallback: number,
  ceiling: number,
) {
  if (typeof value !== "string" || !/^\d{1,4}$/.test(value)) return fallback;
  return Math.min(Number(value), ceiling);
}

export function exploreFilters(
  search: ExploreQuery,
  section: ExploreSection,
  today: string,
): ExploreFilters {
  const activities = section === "activities";
  const last = addCalendarDays(today, exploreCalendarDays - 1);
  const dates = activities
    ? [...new Set(values(search.date))]
        .filter(
          (date) => date >= today && date <= last && validCalendarDate(date),
        )
        .sort()
        .slice(0, exploreDateLimit)
    : [];
  const max = activities
    ? boundedNumber(search.max, explorePriceCap, explorePriceCap)
    : explorePriceCap;
  return {
    query: clean(search.query, COACH_DIRECTORY_QUERY_LIMIT),
    area: clean(search.area, 120),
    layout: search.layout === "map" ? "map" : "cards",
    dates,
    categories: COACH_DISCIPLINES.filter((discipline) =>
      values(search.category).includes(discipline),
    ),
    formats: activities
      ? (Object.keys(exploreFormats) as ExploreFormat[]).filter((format) =>
          values(search.format).includes(format),
        )
      : [],
    sessionTypeId:
      activities &&
      typeof search.sessionType === "string" &&
      isCanonicalUuid(search.sessionType)
        ? search.sessionType.toLowerCase()
        : null,
    host:
      !activities && (search.host === "coach" || search.host === "gym")
        ? search.host
        : "all",
    min: activities
      ? Math.min(boundedNumber(search.min, 0, explorePriceCap), max)
      : 0,
    max,
    limit: Math.max(
      exploreListPageSize,
      boundedNumber(search.limit, exploreListPageSize, 500),
    ),
  };
}

export function exploreParams(filters: ExploreFilters) {
  const params = new URLSearchParams();
  if (filters.query) params.set("query", filters.query);
  if (filters.area) params.set("area", filters.area);
  if (filters.layout === "map") params.set("layout", "map");
  for (const date of filters.dates) params.append("date", date);
  for (const category of filters.categories)
    params.append("category", category);
  for (const format of filters.formats) params.append("format", format);
  if (filters.sessionTypeId) params.set("sessionType", filters.sessionTypeId);
  if (filters.host !== "all") params.set("host", filters.host);
  if (filters.min) params.set("min", String(filters.min));
  if (filters.max !== explorePriceCap) params.set("max", String(filters.max));
  if (filters.limit > exploreListPageSize)
    params.set("limit", String(filters.limit));
  return params;
}

export function exploreHref(
  section: ExploreSection,
  filters: ExploreFilters,
  paths: ExplorePaths = explorePaths,
) {
  const params = exploreParams(filters);
  return `${paths[section]}${params.size ? `?${params}` : ""}`;
}

export function canonicalExploreHref(
  section: ExploreSection,
  filters: ExploreFilters,
  search: ExploreQuery,
  paths: ExplorePaths = explorePaths,
) {
  const expected = exploreParams(filters);
  if (typeof search.pin === "string" && /^[\w-]{1,120}$/.test(search.pin)) {
    expected.set("pin", search.pin);
  }
  const actual = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    for (const item of values(value)) actual.append(key, item);
  }
  const target = expected.toString();
  expected.sort();
  actual.sort();
  return expected.toString() === actual.toString()
    ? null
    : `${paths[section]}${target ? `?${target}` : ""}`;
}

export function legacyCoachExploreHref(
  search: ExploreQuery,
  today: string,
  paths: ExplorePaths = explorePaths,
) {
  if (!legacyKeys.some((key) => search[key] !== undefined)) return null;

  const section = ["date", "format", "sessionType", "min", "max"].some(
    (key) => search[key] !== undefined,
  )
    ? "activities"
    : "communities";
  const category = values(search.discipline).flatMap((value) => {
    const discipline = marketplaceDiscipline(value);
    return discipline ? [discipline] : [];
  });
  const translated = {
    ...search,
    query: search.query ?? search.q,
    area: search.area ?? search.location,
    category: search.category ?? category,
    layout: search.layout ?? (search.view === "map" ? "map" : undefined),
    host: search.host ?? (section === "communities" ? "coach" : undefined),
  };
  return canonicalExploreHref(
    section,
    exploreFilters(translated, section, today),
    search,
    paths,
  );
}

const fold = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export function matchesExploreText(text: readonly string[], query: string) {
  if (!query) return true;
  const haystack = fold(text.join(" "));
  return fold(query)
    .split(/\s+/u)
    .every((term) => haystack.includes(term));
}

export function matchesExploreItem(item: ExploreItem, filters: ExploreFilters) {
  const terms = [item.title, item.description, item.place, ...item.categories];
  if ("organizer" in item) terms.push(item.organizer.name);
  return (
    matchesExploreText(
      terms,
      marketplaceDiscipline(filters.query) ?? filters.query,
    ) &&
    matchesExploreText(
      [item.place, item.point.label],
      filters.area.toLowerCase() === "berlin" ? "" : filters.area,
    ) &&
    (!filters.categories.length ||
      filters.categories.some((category) => item.categories.includes(category)))
  );
}

export function matchesExplorePrice(
  priceCents: number | null,
  filters: ExploreFilters,
) {
  const openMaximum = filters.max === explorePriceCap;
  if (!filters.min && openMaximum) return true;
  return (
    priceCents !== null &&
    priceCents >= filters.min * 100 &&
    (openMaximum || priceCents <= filters.max * 100)
  );
}

export function eventExploreDates(
  session: Pick<GroupSession, "startsAt" | "slug" | "seriesDates">,
  selected: readonly string[],
): readonly ExploreDate[] {
  return (session.seriesDates?.length ? session.seriesDates : [session])
    .map(({ slug, startsAt }) => ({
      date: calendarDate(startsAt),
      startsAt,
      href: `/events/${encodeURIComponent(slug)}`,
    }))
    .filter(({ date }) => !selected.length || selected.includes(date));
}

export function sortedExploreDates(dates: readonly ExploreDate[]) {
  return [...new Map(dates.map((item) => [item.href, item])).values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.startsAt
        ? Date.parse(a.startsAt) - Date.parse(b.startsAt ?? a.startsAt)
        : 0) ||
      a.href.localeCompare(b.href),
  );
}
