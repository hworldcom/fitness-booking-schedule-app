import assert from "node:assert/strict";
import test from "node:test";
import { privateListings } from "@/server/explore/private-listings";
import { publicCatalogBatch } from "@/server/db/coaches/public-session-catalog-repository";
import { privateSummaryBatch } from "@/server/db/coaches/private-schedule-summary-repository";
import type { DatabaseConnection } from "@/server/db/client";

const catalog = {
  enabled: true,
  types: [
    {
      id: "93400000-0000-4000-8000-000000000001",
      format: "private",
      name: "Boxing",
      description: "Footwork",
      color: "#2563eb",
      durationMinutes: 60,
      defaultLocationId: null,
      bookable: true,
      archived: false,
      revision: 1,
    },
  ],
  locations: [
    {
      id: "93400000-0000-4000-8000-000000000002",
      name: "Studio",
      label: "Berlin",
    },
  ],
};
const entries = Array.from({ length: 103 }, (_, i) => ({
  coach: { slug: "coach-" + i },
  todaySlots: [],
}));
const week = (slug: string) =>
  Array.from({ length: 7 }, (_, i) => ({
    slug,
    date: "2026-10-" + (19 + i),
    open_slots: 0,
  }));

test("103 eligible coaches take 15 statements in five bounded batches, independent of row order", async () => {
  let statements = 0,
    closed = 0;
  function connection(...results: unknown[][]) {
    return {
      db: {
        execute: async () => {
          statements++;
          return results.shift();
        },
      },
      queryClient: {
        end: async () => {
          closed++;
        },
      },
    } as unknown as DatabaseConnection;
  }
  const batches: number[] = [];
  const result = await privateListings(entries, {
    catalogs: async (slugs) => {
      batches.push(slugs.length);
      return publicCatalogBatch(
        slugs,
        connection(
          [{ installed: true, private_settings: true }],
          slugs.map((slug) => ({ slug, catalog })).reverse(),
        ),
      );
    },
    summaries: async (slugs) =>
      privateSummaryBatch(
        slugs,
        connection([...slugs].reverse().flatMap(week)),
      ),
  });
  assert.deepEqual(batches, [25, 25, 25, 25, 3]);
  assert.equal(statements, 15);
  assert.equal(closed, 10);
  assert.equal(result.unavailable, false);
  assert.deepEqual(
    [...result.listings.keys()],
    entries.map((e) => e.coach.slug),
  );
  assert.equal(result.listings.get("coach-1")?.summary.count, 0);
});
test("hidden coaches, disabled catalogs and classes need no preview, incomplete reads are unavailable", async () => {
  const rows = [
    null,
    { ...catalog, enabled: false },
    { ...catalog, locations: [] },
    { ...catalog, types: [{ ...catalog.types[0], format: "group" }] },
    catalog,
    catalog,
    {},
  ];
  const connection = (...results: unknown[][]) =>
    ({
      db: { execute: async () => results.shift() },
      queryClient: { end: async () => {} },
    }) as unknown as DatabaseConnection;
  const result = await privateListings(entries.slice(0, rows.length), {
    catalogs: async (slugs) =>
      publicCatalogBatch(
        slugs,
        connection(
          [{ installed: true }],
          slugs.map((slug, i) => ({ slug, catalog: rows[i] })),
        ),
      ),
    summaries: async (slugs) => {
      assert.deepEqual(slugs, ["coach-4", "coach-5"]);
      return privateSummaryBatch(
        slugs,
        connection([...week("coach-4").slice(1), ...week("coach-5")]),
      );
    },
  });
  assert.equal(result.unavailable, true);
  assert.deepEqual([...result.listings.keys()], ["coach-5"]);
});
test("a failed batch cannot establish emptiness or stop the next batch", async () => {
  let calls = 0,
    previews = 0;
  const result = await privateListings(entries.slice(0, 26), {
    catalogs: async (slugs) => {
      if (++calls === 1) throw Error("offline");
      return new Map(slugs.map((slug) => [slug, null]));
    },
    summaries: async () => {
      previews++;
      return new Map();
    },
  });
  assert.equal(calls, 2);
  assert.equal(previews, 0);
  assert.equal(result.unavailable, true);
  assert.equal(result.listings.size, 0);
});
