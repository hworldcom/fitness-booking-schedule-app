import "server-only";
import { sql } from "drizzle-orm";
import { privateScheduleSummary } from "@/domain/private-schedule-summary";
import {
  withDatabaseConnection,
  type DatabaseConnection,
} from "@/server/db/client";

export async function typedPrivateScheduleSummaryRecord(
  slug: string,
  connection?: DatabaseConnection,
) {
  return withDatabaseConnection(async ({ db }) => {
    // Reuse full-fit/venue/conflict authority. Aggregate inside PostgreSQL so
    // no individual private time or identifier leaves this repository.
    const rows = await db.execute<{ date: string; open_slots: number }>(sql`
      select to_char(local_date, 'YYYY-MM-DD') as date, open_slots
      from app.public_private_schedule_preview(${slug}) order by local_date
    `);
    return privateScheduleSummary(
      rows.map((row) => ({ date: row.date, count: row.open_slots })),
    );
  }, connection);
}

// Keep venue and conflict checks inside the existing public projection.
export async function privateSummaryBatch(
  slugs: readonly string[],
  connection?: DatabaseConnection,
) {
  return withDatabaseConnection(async ({ db }) => {
    // The preview takes a transaction lock per coach. Acquire overlapping
    // batches in the same order even when directory ranking differs.
    const orderedSlugs = [...new Set(slugs)].sort();
    const rows = await db.execute<{
      slug: string;
      date: string;
      open_slots: number;
    }>(sql`
      select candidate.slug, to_char(day.local_date, 'YYYY-MM-DD') as date, day.open_slots
      from jsonb_array_elements_text(${JSON.stringify(orderedSlugs)}::jsonb) candidate(slug)
      cross join lateral app.public_private_schedule_preview(candidate.slug) day
      order by candidate.slug, day.local_date
    `);
    const bySlug = new Map<string, { date: string; count: number }[]>();
    for (const { slug, date, open_slots } of rows) {
      const days = bySlug.get(slug) ?? [];
      days.push({ date, count: open_slots });
      bySlug.set(slug, days);
    }
    const summaries = new Map<
      string,
      ReturnType<typeof privateScheduleSummary>
    >();
    for (const [slug, days] of bySlug) {
      try {
        summaries.set(slug, privateScheduleSummary(days));
      } catch {
        // Absent and incomplete weeks must remain unavailable.
      }
    }
    return summaries;
  }, connection);
}
