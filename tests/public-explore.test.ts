import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalExploreHref,
  discoveryExplorePaths,
  eventExploreDates,
  exploreFilters,
  exploreHref,
  legacyCoachExploreHref,
  matchesExplorePrice,
  sortedExploreDates,
} from "@/explore/contracts";
import { legacyEventsHref } from "@/explore/event-redirect";

const today = "2026-12-21";

test("the app host keeps search, filters and map state at its root", () => {
  const search = { query: "Boxing", layout: "map", format: "event" };
  const filters = exploreFilters(search, "activities", today);
  assert.equal(
    exploreHref("activities", filters, discoveryExplorePaths),
    "/?query=Boxing&layout=map&format=event",
  );
  assert.equal(
    exploreHref("activities", filters),
    "/explore?query=Boxing&layout=map&format=event",
  );
  assert.equal(
    canonicalExploreHref(
      "activities",
      filters,
      { ...search, pin: "listing-1", old: "1" },
      discoveryExplorePaths,
    ),
    "/?query=Boxing&layout=map&format=event&pin=listing-1",
  );
  assert.equal(
    legacyCoachExploreHref(
      { q: "Boxing", format: "event" },
      today,
      discoveryExplorePaths,
    ),
    "/?query=Boxing&format=event",
  );
  const community = exploreFilters({ host: "gym" }, "communities", today);
  assert.equal(
    exploreHref("communities", community, discoveryExplorePaths),
    "/explore/communities?host=gym",
  );
});

test("old event bookmarks map to canonical Explore filters and drop directory cursors", () => {
  const sessionType = "3a638b75-18fb-49b2-94ce-7eae1e140d28";
  assert.equal(legacyEventsHref({}, today), "/explore");
  assert.equal(legacyEventsHref({ discipline: "invalid" }, today), "/explore");
  assert.equal(
    legacyEventsHref({ sessionType }, today),
    `/explore?sessionType=${sessionType}`,
  );
  assert.equal(
    legacyEventsHref(
      {
        discipline: "Boxing",
        location: "Mitte & Wedding",
        view: "map",
        week: "2026-12-21",
        afterAt: "old-directory-cursor",
        afterId: "old-directory-id",
      },
      "2026-12-26",
    ),
    "/explore?area=Mitte+%26+Wedding&layout=map&date=2026-12-26&date=2026-12-27&category=Boxing&format=group&format=event",
  );
  assert.equal(
    legacyEventsHref({ week: "2026-12-14" }, today),
    "/explore?format=group&format=event",
  );
  assert.equal(
    exploreFilters({ sessionType }, "communities", today).sessionTypeId,
    null,
  );
  assert.equal(
    exploreFilters(
      { sessionType: [sessionType, sessionType] },
      "activities",
      today,
    ).sessionTypeId,
    null,
  );
});

test("Explore normalizes shareable multi-date activity filters", () => {
  const query = {
    query: "  hard  boxing ",
    layout: "map",
    date: [
      "2026-12-28",
      "2026-12-23",
      "2026-12-28",
      "2026-12-20",
      "2027-02-29",
    ],
    category: ["Boxing", "unsupported"],
    format: ["group", "event"],
    min: "15",
    max: "35",
  };
  const filters = exploreFilters(query, "activities", today);
  assert.deepEqual(filters.dates, ["2026-12-23", "2026-12-28"]);
  assert.deepEqual(filters.categories, ["Boxing"]);
  assert.equal(legacyCoachExploreHref(query, today), null);
  assert.equal(
    exploreHref("activities", filters),
    "/explore?query=hard+boxing&layout=map&date=2026-12-23&date=2026-12-28&category=Boxing&format=group&format=event&min=15&max=35",
  );
  assert.equal(
    canonicalExploreHref(
      "communities",
      exploreFilters({ query: "   " }, "communities", today),
      { query: "   " },
    ),
    "/explore/communities",
  );
  assert.equal(
    canonicalExploreHref(
      "communities",
      exploreFilters({ layout: "map", host: "gym" }, "communities", today),
      { layout: "map", host: "gym", pin: "gym-1" },
    ),
    null,
  );
});

test("retired coach directory links preserve display and compatible filters in Communities", () => {
  for (const search of [{ view: "list" }, { saved: "1", view: "list" }])
    assert.equal(
      legacyCoachExploreHref(search, today),
      "/explore/communities?host=coach",
    );
  assert.equal(
    legacyCoachExploreHref(
      {
        q: "  hard  boxing ",
        location: " Mitte & Wedding ",
        view: "map",
        session: "group",
        discipline: ["bjj", "boxing", "BJJ", "unknown"],
      },
      today,
    ),
    "/explore/communities?query=hard+boxing&area=Mitte+%26+Wedding&layout=map&category=Boxing&category=Brazilian+Jiu-Jitsu&host=coach",
  );
  assert.equal(
    legacyCoachExploreHref(
      {
        view: "map",
        layout: "cards",
        format: "event",
        query: "current",
        q: "old",
        saved: "1",
        date: "2026-12-23",
      },
      today,
    ),
    "/explore?query=current&date=2026-12-23&format=event",
  );
});

test("open upper price and Free-only stay distinct, and unknown prices are not free", () => {
  const open = exploreFilters({}, "activities", today);
  const free = exploreFilters({ min: "0", max: "0" }, "activities", today);
  assert.equal(matchesExplorePrice(null, open), true);
  assert.equal(matchesExplorePrice(45_000, open), true);
  assert.equal(matchesExplorePrice(0, free), true);
  assert.equal(matchesExplorePrice(null, free), false);
  assert.equal(matchesExplorePrice(1, free), false);
  assert.equal(
    matchesExplorePrice(
      1550,
      exploreFilters({ min: "15", max: "16" }, "activities", today),
    ),
    true,
  );
});

test("Berlin dates filter recurring class links without substituting the anchor occurrence", () => {
  const date = (slug: string, startsAt: string) => ({
    slug,
    startsAt,
    endsAt: startsAt,
  });
  const first = date("first", "2026-12-21T22:30:00Z");
  const localNextDay = date("second", "2026-12-23T23:30:00Z");
  const nextWeek = date("third", "2026-12-28T15:00:00Z");
  const firstWeek = eventExploreDates(
    { ...first, seriesDates: [first, localNextDay] },
    ["2026-12-24", "2026-12-28"],
  );
  const secondWeek = eventExploreDates(
    { ...nextWeek, seriesDates: [nextWeek] },
    ["2026-12-24", "2026-12-28"],
  );
  assert.deepEqual(
    sortedExploreDates([...secondWeek, ...firstWeek, ...firstWeek]).map(
      (item) => [item.date, item.href],
    ),
    [
      ["2026-12-24", "/events/second"],
      ["2026-12-28", "/events/third"],
    ],
  );
  assert.equal(eventExploreDates(first, ["2026-12-22"]).length, 0);
});
