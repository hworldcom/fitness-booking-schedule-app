import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const supabaseDirectory = fileURLToPath(
  new URL("../../supabase/", import.meta.url),
);
export const archiveCutoff = "20261223000200";
export const archiveDirectory = join(
  supabaseDirectory,
  "migration-history",
  archiveCutoff,
);
export const activeDirectory = join(supabaseDirectory, "migrations");
export const baselineFile = "20261223000300_baseline.sql";
export const baselineVersion = baselineFile.slice(0, 14);
export const migrationDigest = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

const migrationFilename = /^\d{14}_[a-z0-9_]+\.sql$/;
const version = (file) => file.slice(0, 14);

function migrationFiles(directory) {
  const files = readdirSync(directory)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  if (
    files.some((file) => !migrationFilename.test(file)) ||
    new Set(files.map(version)).size !== files.length
  )
    throw new Error("Migration filenames must use unique 14-digit versions.");
  return files;
}

export function readArchivedMigrations() {
  const manifest = JSON.parse(
    readFileSync(join(archiveDirectory, "manifest.json"), "utf8"),
  );
  const files = migrationFiles(archiveDirectory);
  if (
    manifest.cutoff !== archiveCutoff ||
    manifest.baseline !== baselineFile ||
    !/^[0-9a-f]{40}$/.test(manifest.sourceRevision) ||
    files[0] !== "20261016000100_baseline.sql" ||
    version(files.at(-1) ?? "") !== archiveCutoff ||
    files.length !== 102 ||
    JSON.stringify(files) !==
      JSON.stringify(manifest.migrations.map(({ file }) => file))
  )
    throw new Error(
      "Archived migration membership or order differs from the manifest.",
    );

  for (const { file, sha256 } of manifest.migrations) {
    if (migrationDigest(readFileSync(join(archiveDirectory, file))) !== sha256)
      throw new Error(`Archived migration has changed: ${file}`);
  }
  return { manifest, files };
}

export function readMigrationHistory() {
  const { manifest, files: archived } = readArchivedMigrations();
  const active = migrationFiles(activeDirectory);
  if (
    active[0] !== baselineFile ||
    migrationDigest(readFileSync(join(activeDirectory, baselineFile))) !==
      manifest.baselineSha256
  )
    throw new Error(
      "The fresh baseline is missing, out of order or differs from its manifest.",
    );
  return { archived, active };
}

export function planMigrationHistory(
  { archived, active },
  { versions, hasApp },
) {
  const installed = new Set(versions);
  const hasVersions = versions.length > 0;
  if (installed.size !== versions.length || hasVersions !== hasApp)
    throw new Error(
      "The app schema and migration ledger disagree. Inspect the target before migrating.",
    );

  const retained = installed.has(version(archived[0]));
  const forward = active.slice(1);
  const files = retained ? [...archived, ...forward] : active;
  const known = new Set(files.map(version));
  const unknown = versions.filter((item) => !known.has(item));
  if (
    unknown.length ||
    (versions.length && !retained && !installed.has(baselineVersion))
  )
    throw new Error(
      `Unknown or mixed migration history (${unknown.join(", ") || "missing baseline"}). Use a matching release or review the target history.`,
    );

  const pending = files.filter((file) => !installed.has(version(file)));
  const latest = [...installed].sort().at(-1);
  if (
    retained &&
    latest > archiveCutoff &&
    pending.some((file) => version(file) <= archiveCutoff)
  )
    throw new Error(
      "The retained database has forward migrations before the archived chain is complete.",
    );
  return {
    lineage: retained ? "retained" : "baseline",
    files,
    pending,
    hasGaps: hasVersions && pending.some((file) => version(file) < latest),
  };
}

export function migrationPath(file) {
  return join(
    version(file) <= archiveCutoff ? archiveDirectory : activeDirectory,
    file,
  );
}
