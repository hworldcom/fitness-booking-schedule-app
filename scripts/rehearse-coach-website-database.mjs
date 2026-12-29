import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  LOCAL_SUPABASE_DATABASE_CONTAINER,
  assertLocalSupabaseConfiguration,
} from "./lib/local-supabase-project.mjs";

assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const container = LOCAL_SUPABASE_DATABASE_CONTAINER;
const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
const created = [];
function docker(args, input) {
  return execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...args],
    {
      input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
}
function psql(database, input) {
  assert.match(database, /^dev0321_[a-z0-9_]+$/);
  return docker(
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
      "--single-transaction",
    ],
    input,
  );
}
const directory = "supabase/migrations";
const cleanup = "20261229000300_remove_unused_coach_website_content.sql";
const migrations = readdirSync(directory)
  .filter((file) => file.endsWith(".sql"))
  .sort();
assert.ok(migrations.includes(cleanup));
const readMigration = (file) => readFileSync(`${directory}/${file}`, "utf8");
const seed = readFileSync("supabase/seed.sql", "utf8");
// Schema only: copy no retained identities, tokens, objects or private records.
const infrastructure = docker([
  "pg_dump",
  "-U",
  "supabase_admin",
  "-d",
  "postgres",
  "--schema-only",
]);
const snapshot = `select jsonb_object_agg(table_name,rows) from (
  select 'profiles' table_name,coalesce(jsonb_agg(to_jsonb(t) order by id),'[]'::jsonb) rows from app.profiles t
  union all select 'coaches',coalesce(jsonb_agg(to_jsonb(t) order by profile_id),'[]'::jsonb) from app.coach_profiles t
  union all select 'locations',coalesce(jsonb_agg(to_jsonb(t) order by id),'[]'::jsonb) from app.coach_training_locations t
  union all select 'objects',coalesce(jsonb_agg(to_jsonb(t) order by id),'[]'::jsonb) from storage.objects t
) preserved;`;
try {
  for (const mode of ["fresh", "upgrade"]) {
    const database = `dev0321_${suffix}_${mode}`;
    docker(["createdb", "-U", "supabase_admin", "-O", "postgres", database]);
    created.push(database);
    psql(database, infrastructure + "\nDROP SCHEMA app CASCADE;\n");
    for (const file of migrations.filter((file) => file < cleanup))
      psql(database, readMigration(file));
    if (mode === "upgrade") {
      psql(database, seed);
      psql(
        database,
        `
        insert into app.coach_website_content(run_id, profile_id, revision, content, card_path, hero_path)
        select run_id, profile_id, 7,
          '{"brandLabel":"Original Studio","introduction":"Original introduction","focusLabels":["Boxing"],"links":[{"label":"Original link","url":"https://example.com/"}],"languages":["English","Tiếng Việt"],"socialLinks":{"instagram":"https://instagram.com/example"},"websiteUrl":"https://example.org/","approach":"Old approach","experience":"Old qualifications","faqs":[{"question":"Old question","answer":"Old answer"}]}'::jsonb,
          profile_id::text || '/93210000-0000-4000-8000-000000000101.webp',
          profile_id::text || '/93210000-0000-4000-8000-000000000102.webp'
        from app.coach_profiles order by profile_id limit 1;
        insert into storage.objects(bucket_id, name, metadata)
        select 'coach-banners', path, '{"mimetype":"image/webp","size":100}'::jsonb
        from app.coach_website_content cross join lateral unnest(array[card_path, hero_path]) as banner(path)
        where path is not null;
      `,
      );
      const normalizeContent = `select to_jsonb(w) || jsonb_build_object(
        'content', content - array['approach', 'experience', 'faqs']
      ) from app.coach_website_content w order by run_id, profile_id;`;
      const remaining = psql(database, normalizeContent);
      const before = psql(database, snapshot);
      assert.match(remaining, /Original Studio/);
      assert.equal(
        psql(
          database,
          `select count(*) from app.coach_website_content
        where content ?& array['approach', 'experience', 'faqs'];`,
        ),
        "1\n",
      );
      psql(database, readMigration(cleanup));
      assert.equal(
        psql(
          database,
          "select to_jsonb(w) from app.coach_website_content w order by run_id, profile_id;",
        ),
        remaining,
        "Upgrade must remove exactly three keys and preserve revision, paths and timestamps.",
      );
      assert.equal(
        psql(database, snapshot),
        before,
        "Upgrade changed other records.",
      );
    } else {
      psql(database, readMigration(cleanup));
      psql(database, seed);
    }
    for (const file of migrations.filter((file) => file > cleanup))
      psql(database, readMigration(file));
    const output = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--conditions=react-server",
        "--test",
        "--test-concurrency=1",
        "tests/database/coach-website.test.ts",
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          DATABASE_TEST_URL: `postgresql://postgres:postgres@127.0.0.1:55322/${database}`,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    process.stdout.write(output);
    console.log(
      `Passed MOV-519 ${mode} migration, restricted-runtime/RLS/revision/banner checks.`,
    );
  }
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : "Website database rehearsal failed.",
  );
  if (error?.stdout) console.error(String(error.stdout));
  if (error?.stderr) console.error(String(error.stderr));
  process.exitCode = 1;
} finally {
  for (const database of created.reverse()) {
    try {
      docker(["dropdb", "-U", "supabase_admin", database]);
      console.log(`Removed ${database}.`);
    } catch {
      console.error(
        `Cleanup failed for owned disposable database ${database}.`,
      );
      process.exitCode = 1;
    }
  }
}
