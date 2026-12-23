import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { assertLocalSupabaseConfiguration } from "./lib/local-supabase-project.mjs";
import {
  migrationPath,
  planMigrationHistory,
  readMigrationHistory,
  supabaseDirectory,
} from "./lib/migration-history.mjs";

const config = join(supabaseDirectory, "config.toml");
const binary = fileURLToPath(
  new URL("../node_modules/.bin/supabase", import.meta.url),
);

async function localLedger() {
  const sql = postgres(
    "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
    {
      max: 1,
      connect_timeout: 5,
      prepare: false,
    },
  );
  try {
    return await sql.begin("read only", async (tx) => {
      const [schema] = await tx`
        select to_regnamespace('app') is not null as "hasApp",
          to_regclass('supabase_migrations.schema_migrations') is not null as "hasLedger"
      `;
      const entries = schema.hasLedger
        ? await tx`select version from supabase_migrations.schema_migrations order by version`
        : [];
      return {
        hasApp: schema.hasApp,
        versions: entries.map(({ version }) => version),
      };
    });
  } finally {
    await sql.end();
  }
}

function populate(workdir, plan) {
  const supabase = join(workdir, "supabase");
  const migrations = join(supabase, "migrations");
  mkdirSync(supabase);
  mkdirSync(migrations);
  copyFileSync(config, join(supabase, "config.toml"));
  for (const file of plan.files)
    copyFileSync(migrationPath(file), join(migrations, file));
}

function printPlan(plan) {
  console.log(
    `Migration history: ${plan.lineage}. Pending: ${plan.pending.length}.`,
  );
  for (const file of plan.pending) console.log(file);
}

async function main(args) {
  const history = readMigrationHistory();
  if (args.length === 3 && args[0] === "--prepare") {
    const versions = readFileSync(args[1], "utf8")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (
      !versions.length ||
      versions.some((version) => !/^\d{14}$/.test(version))
    )
      throw new Error(
        "Provide a nonempty read-only ledger export with one migration version per line.",
      );
    const plan = planMigrationHistory(history, { versions, hasApp: true });
    const workdir = resolve(args[2]);
    mkdirSync(workdir, { mode: 0o700 });
    try {
      populate(workdir, plan);
    } catch (error) {
      rmSync(workdir, { recursive: true, force: true });
      throw error;
    }
    printPlan(plan);
    if (plan.hasGaps)
      console.log(
        "Review the earlier missing versions before using --include-all.",
      );
    console.log(
      `Prepared migration workdir ${workdir}. No database connection was made.`,
    );
    return;
  }

  if (args.length !== 0 && !(args.length === 1 && args[0] === "--check"))
    throw new Error(
      "Usage: npm run db:migrate -- [--check | --prepare LEDGER_FILE NEW_WORKDIR]",
    );

  assertLocalSupabaseConfiguration(readFileSync(config, "utf8"));
  const plan = planMigrationHistory(history, await localLedger());
  printPlan(plan);
  if (plan.hasGaps)
    throw new Error(
      "The local migration ledger has gaps. Review the missing versions before applying them.",
    );
  if (args.length || !plan.pending.length) return;

  const workdir = mkdtempSync(join(tmpdir(), "movx-migrate-"));
  try {
    populate(workdir, plan);
    const result = spawnSync(
      process.platform === "win32" ? `${binary}.cmd` : binary,
      ["migration", "up", "--local", "--workdir", workdir],
      { stdio: "inherit" },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error("Supabase could not apply the planned local migrations.");
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(
    error instanceof Error ? error.message : "Migration planning failed.",
  );
  process.exitCode = 1;
});
