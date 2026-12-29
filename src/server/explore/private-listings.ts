import "server-only";
import { isCoachPublicSlug, type CoachDirectoryEntry } from "@/domain/coaches";
import {
  legacyPrivateScheduleSummary,
  type PrivateScheduleSummary,
} from "@/domain/private-schedule-summary";
import type { SessionCatalog } from "@/domain/typed-sessions";
import { publicCatalogBatch } from "@/server/db/coaches/public-session-catalog-repository";
import { privateSummaryBatch } from "@/server/db/coaches/private-schedule-summary-repository";

const BATCH_SIZE = 25;
const publicReads = {
  catalogs: publicCatalogBatch,
  summaries: privateSummaryBatch,
};
export type PrivateListing = {
  types: SessionCatalog["types"];
  summary: Extract<PrivateScheduleSummary, { status: "ready" }>;
};

// Preserve directory order for ties. A failed batch only affects its own candidates.
export async function privateListings(
  entries: readonly {
    coach: { slug: string };
    todaySlots: CoachDirectoryEntry["todaySlots"];
  }[],
  reads = publicReads,
) {
  const listings = new Map<string, PrivateListing>();
  let unavailable = false;
  const now = new Date().toISOString();
  for (let start = 0; start < entries.length; start += BATCH_SIZE) {
    const batch = entries
      .slice(start, start + BATCH_SIZE)
      .filter((entry) => isCoachPublicSlug(entry.coach.slug));
    if (!batch.length) continue;
    try {
      const catalogs = await reads.catalogs(
        batch.map((entry) => entry.coach.slug),
      );
      const typed = new Map<string, PrivateListing["types"]>();
      for (const {
        coach: { slug },
        todaySlots,
      } of batch) {
        const catalog = catalogs.get(slug);
        if (catalog === undefined) {
          unavailable = true;
          continue;
        }
        if (!catalog) continue;
        const types = catalog.types.filter(
          (type) =>
            type.format === "private" && type.bookable && !type.archived,
        );
        if (catalog.enabled) {
          if (types.length && catalog.locations.length) typed.set(slug, types);
        } else if (todaySlots.length) {
          try {
            listings.set(slug, {
              types,
              summary: legacyPrivateScheduleSummary(todaySlots, now),
            });
          } catch {
            unavailable = true;
          }
        }
      }
      if (!typed.size) continue;
      const summaries = await reads.summaries([...typed.keys()]);
      for (const [slug, types] of typed) {
        const summary = summaries.get(slug);
        if (summary) listings.set(slug, { types, summary });
        else unavailable = true;
      }
    } catch {
      unavailable = true;
    }
  }
  return { listings, unavailable };
}
