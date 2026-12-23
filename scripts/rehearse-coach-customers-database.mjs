import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
  assertLocalSupabaseConfiguration,
} from "./lib/local-supabase-project.mjs";

assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const database = `mov288_customers_${randomUUID().replaceAll("-", "")}`;
const docker = (args, input) =>
  execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...args],
    { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
const query = (input) =>
  docker(
    [
      "psql",
      "-X",
      "-qAt",
      "-U",
      "supabase_admin",
      "-d",
      database,
      "-v",
      "ON_ERROR_STOP=1",
    ],
    input,
  );
const migration = readFileSync(
  "supabase/migration-history/20261223000200/20261221000800_coach_customer_roster.sql",
  "utf8",
);
let created = false;
try {
  const infrastructure = docker([
    "pg_dump",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
    "--schema-only",
  ]);
  docker(["createdb", "-U", "supabase_admin", "-O", "postgres", database]);
  created = true;
  query(infrastructure);
  // Restore the preceding function if the live local schema already has this update.
  query(
    readFileSync(
      "supabase/migration-history/20261223000200/20261127000100_unified_coach_athletes.sql",
      "utf8",
    ),
  );
  query(
    "drop function if exists app.current_coach_customers(text,integer,text,timestamptz,text);",
  );
  query(`begin;\n${migration}\nrollback;`);
  assert.equal(
    query(
      "select to_regprocedure('app.current_coach_customers(text,integer,text,timestamptz,text)') is null;",
    ).trim(),
    "t",
  );
  query(readFileSync("supabase/seed.sql", "utf8"));
  const fixture = readFileSync(
    "scripts/sql/rehearse-coach-customers.sql",
    "utf8",
  );
  query(
    `begin;\n${fixture.replace("-- Install customer migration here.", () => migration)}\nrollback;`,
  );
  console.log(
    "PASS customer migration rollback, legacy projection, scoped sections, search, bounded cursor, and restricted runtime",
  );
} finally {
  if (created) docker(["dropdb", "-U", "supabase_admin", "--force", database]);
}
