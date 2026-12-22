import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalExploreHref,
  eventExploreDates,
  exploreFilters,
  exploreHref,
  isLegacyExploreQuery,
  matchesExplorePrice,
  sortedExploreDates,
} from "@/explore/contracts";

const today = "2026-12-21";

test("Explore separates legacy coach links from shareable multi-date activity filters", () => {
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
  assert.equal(isLegacyExploreQuery(query), false);
  assert.equal(isLegacyExploreQuery({ view: "list", saved: "1" }), true);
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
