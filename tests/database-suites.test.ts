import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const run = (args: string[], cwd = process.cwd()) =>
  spawnSync(process.execPath, ["scripts/test-database.mjs", ...args], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH, NODE_ENV: "test" },
  });

test("database inventory covers the directory exactly and carries required fixture modes", () => {
  const list = run(["--list"]);
  assert.equal(list.status, 0, list.stderr);
  for (const line of [
    "coaches.test.ts --suite current",
    "demo-coaches.test.ts --replay rehearse-fitness-database.mjs",
    "public-listings.test.ts --suite current",
    "community-setup.test.ts --suite community",
    "gym-activities.test.ts --suite activities",
    "athlete-training.test.ts --replay rehearse-athlete-training-database.mjs",
    "event-photos.test.ts --replay rehearse-coach-event-terms-database.mjs --event-photos",
    "private-session-settings.test.ts --replay rehearse-coach-event-terms-database.mjs --private-duration",
  ])
    assert.ok(list.stdout.split("\n").includes(line), line);
});

test("a replay of demo-coaches cannot stand in for coaches", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "database-inventory-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync("scripts/lib", join(cwd, "scripts/lib"), { recursive: true });
  cpSync("scripts/test-database.mjs", join(cwd, "scripts/test-database.mjs"));
  mkdirSync(join(cwd, "tests/database"), { recursive: true });
  writeFileSync(join(cwd, "tests/database/coaches.test.ts"), "");
  writeFileSync(
    join(cwd, "scripts/lib/database-suites.json"),
    JSON.stringify({ replays: { "fitness.mjs": ["coaches"] } }),
  );
  writeFileSync(
    join(cwd, "scripts/fitness.mjs"),
    '"tests/database/demo-coaches.test.ts"',
  );
  const result = run(["--list"], cwd);
  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /Missing test in fitness\.mjs: coaches\.test\.ts/,
  );
});

test("unknown suite, custom target and unregistered replay flags fail before creation", () => {
  for (const args of [
    ["--suite", "postgres"],
    ["--suite", "current", "--target", "postgres"],
    ["--replay", "rehearse-coach-event-terms-database.mjs", "--install-local"],
  ]) {
    const result = run(args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Expected --list/);
    assert.equal(result.stdout, "");
  }
});
