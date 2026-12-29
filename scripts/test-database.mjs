import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { withScratchDatabase } from "./lib/scratch-database.mjs";
import registry from "./lib/database-suites.json" with { type: "json" };

const { replays, ...current } = registry;
const routes = new Map();
for (const [suite, tests] of Object.entries({ ...current, ...replays })) {
  const runner = Object.hasOwn(replays, suite)
    ? readFileSync("scripts/" + suite.split(" ")[0], "utf8")
    : null;
  for (const test of tests) {
    const file = test + ".test.ts";
    assert.ok(!routes.has(file), "Duplicate database test " + file);
    if (runner !== null) {
      const path = "tests/database/" + file;
      assert.ok(
        ['"', "'", "`"].some((quote) => runner.includes(quote + path + quote)),
        "Missing test in " + suite + ": " + file,
      );
    }
    routes.set(file, suite);
  }
}
assert.deepEqual(
  [...routes.keys()].sort(),
  readdirSync("tests/database")
    .filter((file) => file.endsWith(".test.ts"))
    .sort(),
  "Classify every database test in scripts/lib/database-suites.json",
);

const args = process.argv.slice(2);
const replay = args.slice(1).join(" ");
const env = Object.fromEntries(
  ["PATH", "HOME", "TMPDIR", "LANG"].map((key) => [key, process.env[key]]),
);
if (args.length === 1 && args[0] === "--list") {
  for (const [file, suite] of routes)
    console.log(
      file,
      Object.hasOwn(replays, suite) ? "--replay " + suite : "--suite " + suite,
    );
} else if (args[0] === "--replay" && Object.hasOwn(replays, replay)) {
  execFileSync(process.execPath, ("scripts/" + replay).split(" "), {
    env,
    stdio: "inherit",
  });
} else {
  assert.ok(
    !args.length ||
      (args.length === 2 &&
        args[0] === "--suite" &&
        Object.hasOwn(current, args[1])),
    "Expected --list, --suite <current suite> or --replay <registered runner>",
  );
  for (const suite of args.length ? [args[1]] : Object.keys(current)) {
    const output = "test-results/database/" + suite + "-" + randomUUID();
    console.log("Running", suite, "with recovery record in", output);
    await withScratchDatabase({ suite, output }, ({ name }) => {
      const target = "@127.0.0.1:55322/" + name;
      execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--conditions=react-server",
          "--test",
          "--test-concurrency=1",
          ...current[suite].map(
            (test) => "tests/database/" + test + ".test.ts",
          ),
        ],
        {
          stdio: "inherit",
          env: {
            ...env,
            DATABASE_TEST_URL: "postgresql://postgres:postgres" + target,
            DATABASE_URL: "postgresql://repx_runtime_login:postgres" + target,
          },
        },
      );
    });
    console.log("PASS", suite, "scratch removed");
  }
}
