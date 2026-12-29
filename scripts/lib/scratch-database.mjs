// Only this module owns creation, migration, retained snapshots and exact cleanup.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { verifiedDatabaseFingerprints } from "./database-fingerprints.mjs";
import {
  assertLocalSupabaseConfiguration,
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
} from "./local-supabase-project.mjs";

const docker = (args, input) =>
  execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...args],
    {
      input,
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
const q = (db, input) =>
  docker(
    [
      "psql",
      "-X",
      "-qAt",
      "-U",
      "supabase_admin",
      "-d",
      db,
      "-v",
      "ON_ERROR_STOP=1",
      "--single-transaction",
    ],
    input,
  );
const hashes = `select jsonb_object_agg(name,hash)from(select schemaname||'.'||tablename name,(xpath('/table/row/hash/text()',query_to_xml(format('select md5(coalesce(jsonb_agg(to_jsonb(x)order by to_jsonb(x)::text)::text,''[]''))hash from %I.%I x',schemaname,tablename),false,false,'')))[1]::text hash from pg_tables where schemaname='app'or(schemaname='auth'and tablename='users')or(schemaname='storage'and tablename in('buckets','objects')))s;`;

function retained() {
  const snapshot = verifiedDatabaseFingerprints(
    q("postgres", "set transaction read only;" + hashes),
  );
  const roles = q(
    "postgres",
    "set transaction read only; select md5(jsonb_agg(to_jsonb(r) order by oid)::text) from pg_authid r;",
  ).trim();
  assert.match(roles, /^[a-f0-9]{32}$/);
  return { snapshot, roles };
}

const prefixes = new Map([
  ["public", "movpublic_"],
  ["current", "mov427_"],
  ["community", "mov484_setup_"],
  ["activities", "mov476_"],
  ["unavailable", null],
]);

export async function withScratchDatabase({ suite, output, scratch }, work) {
  assert.ok(prefixes.has(suite), "Unknown database suite");
  assertLocalSupabaseConfiguration(
    readFileSync("supabase/config.toml", "utf8"),
  );
  const ports = execFileSync("docker", ["port", container, "5432/tcp"], {
    encoding: "utf8",
  });
  assert.match(
    ports,
    /^(?:127\.0\.0\.1|0\.0\.0\.0):55322$/m,
    "Expected the local test database on 55322",
  );
  const prefix = prefixes.get(suite);
  const name = prefix
    ? prefix + randomBytes(suite === "community" ? 6 : 16).toString("hex")
    : null;
  const before = retained();
  const migrations = readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  mkdirSync(output, { recursive: true, mode: 0o700 });
  let created = false;
  const record = () =>
    writeFileSync(
      path.join(output, "recovery.json"),
      JSON.stringify(
        {
          suite,
          name,
          scratch,
          owned: created,
          migrations: name ? migrations : [],
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
  record();
  try {
    if (name) {
      docker(["createdb", "-U", "supabase_admin", "-O", "postgres", name]);
      created = true;
      record();
      const infrastructure = docker([
        "pg_dump",
        "-U",
        "supabase_admin",
        "-d",
        "postgres",
        "--schema-only",
      ]);
      q(name, infrastructure + "\nDROP SCHEMA app CASCADE;");
      for (const file of migrations)
        q(name, readFileSync(path.join("supabase/migrations", file), "utf8"));
      q(name, readFileSync("supabase/seed.sql", "utf8"));
    }
    return await work({
      name,
      query(input) {
        assert.ok(created && name, "No owned database");
        return q(name, input);
      },
    });
  } finally {
    try {
      if (created) {
        docker(["dropdb", "-U", "supabase_admin", name]);
        created = false;
        record();
      }
    } finally {
      const after = retained();
      assert.ok(
        after.snapshot === before.snapshot && after.roles === before.roles,
        "Retained data or role fingerprint changed",
      );
      console.log(
        "PASS retained app, Auth, Storage and role fingerprints unchanged",
      );
    }
  }
}
