import "server-only";
import { sql } from "drizzle-orm";
import { parseSessionTypes, sessionUuid } from "@/domain/session-types";
import type { SessionCatalog } from "@/domain/typed-sessions";
import {
  withDatabaseConnection,
  type DatabaseConnection,
} from "@/server/db/client";

export async function publicSessionCatalogRecord(
  slug: string,
  connection?: DatabaseConnection,
): Promise<SessionCatalog | null> {
  return withDatabaseConnection(async ({ db }) => {
    const catalogFunction = await publicCatalogFunction(db);
    if (!catalogFunction) return { enabled: false, types: [], locations: [] };
    const rows = await db.execute<{ catalog: unknown }>(
      sql`select ${catalogFunction}(${slug}::text) as catalog`,
    );
    if (rows.length !== 1) throw new Error("Session catalog unavailable.");
    return parsePublicCatalog(rows[0].catalog);
  }, connection);
}

async function publicCatalogFunction(db: DatabaseConnection["db"]) {
  // A confirmed absent rollout capability is different from an installed
  // catalog that cannot be read. Do not cache absence across requests.
  const capabilities = await db.execute<{
    installed: boolean;
    private_settings: boolean;
  }>(
    sql`select to_regprocedure('app.public_session_type_catalog(text)') is not null as installed,
        to_regprocedure('app.public_session_type_catalog_with_settings(text)') is not null as private_settings`,
  );
  if (capabilities.length !== 1)
    throw new Error("Session catalog capability unavailable.");
  if (capabilities[0].installed === false) return null;
  if (capabilities[0].installed !== true)
    throw new Error("Invalid session catalog capability.");

  return capabilities[0].private_settings
    ? sql`app.public_session_type_catalog_with_settings`
    : sql`app.public_session_type_catalog`;
}

function parsePublicCatalog(value: unknown): SessionCatalog | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid session catalog.");
  const catalog = value as Record<string, unknown>;
  if (typeof catalog.enabled !== "boolean" || !Array.isArray(catalog.locations))
    throw new Error("Invalid session catalog.");
  const locations = catalog.locations.map((location: unknown) => {
    if (!location || typeof location !== "object" || Array.isArray(location))
      throw new Error("Invalid session catalog location.");
    const row = location as Record<string, unknown>;
    if (
      !sessionUuid(row.id) ||
      typeof row.name !== "string" ||
      typeof row.label !== "string"
    )
      throw new Error("Invalid session catalog location.");
    return { id: row.id, name: row.name, label: row.label };
  });
  return {
    enabled: catalog.enabled,
    types: parseSessionTypes(catalog.types),
    locations,
  };
}

// A missing key marks a failed projection. A verified null is a hidden coach.
export async function publicCatalogBatch(
  slugs: readonly string[],
  connection?: DatabaseConnection,
) {
  return withDatabaseConnection(async ({ db }) => {
    const catalogs = new Map<string, SessionCatalog | null>();
    const catalogFunction = await publicCatalogFunction(db);
    if (!catalogFunction) {
      for (const slug of slugs)
        catalogs.set(slug, { enabled: false, types: [], locations: [] });
      return catalogs;
    }
    const rows = await db.execute<{ slug: string; catalog: unknown }>(sql`
      select candidate.slug, ${catalogFunction}(candidate.slug) as catalog
      from jsonb_array_elements_text(${JSON.stringify(slugs)}::jsonb) candidate(slug)
    `);
    for (const row of rows) {
      try {
        catalogs.set(row.slug, parsePublicCatalog(row.catalog));
      } catch {
        // Keep valid neighbors when an individual catalog is malformed.
      }
    }
    return catalogs;
  }, connection);
}
