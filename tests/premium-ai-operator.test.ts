import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  parsePremiumArgs,
  premiumTarget,
  premiumConfirmation,
  premiumError,
  PremiumOperatorError,
} from "../scripts/lib/premium-ai-operator.mjs";
const operation = randomUUID();
const args = () => [
  "--environment",
  "local",
  "--target",
  "127.0.0.1:55322/postgres",
  "--email",
  "premium-pilot@users.movx.test",
  "--enabled",
  "true",
  "--operation-id",
  operation,
  "--reason",
  "An explicitly authorized local pilot",
  "--operator",
  "fixture-operator",
];
const config = readFileSync("supabase/config.toml", "utf8");
const valid = () => parsePremiumArgs(args());
const code = (expected: string) => (error: unknown) =>
  error instanceof PremiumOperatorError && error.code === expected;
test("premium operator defaults to dry run, requires stable commands and rejects unsafe options", () => {
  const input = valid();
  assert.equal(input.apply, false);
  assert.equal(input.enabled, true);
  assert.equal(input.expected, undefined);
  assert.equal(input.operation, operation);
  assert.deepEqual(parsePremiumArgs(["--help"]), { help: true });
  for (const more of [
    ["--apply"],
    ["--email", "different@example.test"],
    ["--enabled", "false"],
    ["--confirm", "a".repeat(64)],
    ["--sql", "arbitrary"],
    ["--help"],
    ["--unknown"],
  ])
    assert.throws(
      () => parsePremiumArgs([...args(), ...more]),
      (error) => error instanceof PremiumOperatorError,
    );
  for (const [name, value] of [
    ["--environment", "production"],
    ["--environment", "uat"],
    ["--email", "bad\n@example.test"],
    ["--expected-revision", "-1"],
    ["--expected-revision", "1000000"],
    ["--expected-revision", "1.2"],
    ["--operation-id", "00000000-0000-0000-0000-000000000001"],
    ["--reason", "short"],
    ["--operator", "x"],
    ["--reason", "Unsafe\ncontrol text"],
  ]) {
    const copy = args(),
      at = copy.indexOf(name);
    if (at >= 0) copy[at + 1] = value;
    else copy.push(name, value);
    assert.throws(() => parsePremiumArgs(copy), code("invalid"));
  }
});
test("premium target independently pins local endpoint/project and excludes URL role overrides or remote environments", () => {
  const input = valid();
  assert.equal(
    premiumTarget(
      "postgresql://owner:fixture@127.0.0.1:55322/postgres",
      input,
      config,
    ).target,
    input.target,
  );
  for (const raw of [
    undefined,
    "not-a-url",
    "postgresql://owner:fixture@127.0.0.1:55322/postgres?options=-c%20role=app_owner",
    "postgresql://owner:fixture@127.0.0.1:55422/postgres",
    "postgresql://owner:fixture@remote.example:55322/postgres",
    "postgresql://owner:fixture@127.0.0.1:55322/other",
    "postgresql://owner@127.0.0.1:55322/postgres",
    "postgresql://owner:fixture@127.0.0.1:55322/postgres#fragment",
  ])
    assert.throws(
      () => premiumTarget(raw, input, config),
      (error) => error instanceof PremiumOperatorError,
    );
  assert.throws(
    () =>
      premiumTarget(
        "postgresql://owner:fixture@127.0.0.1:55322/postgres",
        input,
        config.replace(
          'project_id = "movx-club-local"',
          'project_id = "unrelated-project"',
        ),
      ),
    code("target-mismatch"),
  );
  assert.throws(
    () =>
      premiumTarget(
        "postgresql://owner:fixture@127.0.0.1:55322/postgres",
        { ...input, target: "localhost:55322/postgres" },
        config,
      ),
    code("target-mismatch"),
  );
});
test("owned rehearsal endpoint needs its exact separate project and port configuration", () => {
  const project = "mov68-notification-qa-123456789a",
    a = args();
  a[a.indexOf("--environment") + 1] = "rehearsal";
  a[a.indexOf("--target") + 1] = "127.0.0.1:55422/postgres";
  a.push("--rehearsal-project", project);
  const input = parsePremiumArgs(a);
  const qa = config
    .replace('"movx-club-local"', JSON.stringify(project))
    .replace("55321", "55421")
    .replace("55322", "55422")
    .replace("55324", "55424");
  assert.equal(
    premiumTarget(
      "postgresql://owner:fixture@127.0.0.1:55422/postgres",
      input,
      qa,
    ).target,
    input.target,
  );
  assert.throws(
    () =>
      premiumTarget(
        "postgresql://owner:fixture@127.0.0.1:55422/postgres",
        input,
        config,
      ),
    code("target-mismatch"),
  );
});
test("apply confirmation binds concrete target, account, operation, transition, revision and audit input", () => {
  const input = valid(),
    identity = {
      authId: randomUUID(),
      profileId: randomUUID(),
      runId: randomUUID(),
    },
    fingerprint = { cluster: "7697309827046584357", databaseId: "5" };
  const confirm = premiumConfirmation(input, identity, fingerprint, 0);
  assert.match(confirm, /^[a-f0-9]{64}$/);
  assert.equal(
    premiumConfirmation({ ...input, expected: 0 }, identity, fingerprint, 0),
    confirm,
  );
  for (const patch of [
    { target: "localhost:55322/postgres" },
    { email: "another@example.test" },
    { enabled: false },
    { operation: randomUUID() },
    { reason: "Different authorized reason" },
    { operator: "another-operator" },
  ])
    assert.notEqual(
      premiumConfirmation({ ...input, ...patch }, identity, fingerprint, 0),
      confirm,
    );
  for (const patch of [
    { authId: randomUUID() },
    { profileId: randomUUID() },
    { runId: randomUUID() },
  ])
    assert.notEqual(
      premiumConfirmation(input, { ...identity, ...patch }, fingerprint, 0),
      confirm,
    );
  assert.notEqual(
    premiumConfirmation(
      input,
      identity,
      { ...fingerprint, cluster: "different" },
      0,
    ),
    confirm,
  );
  assert.notEqual(
    premiumConfirmation(input, identity, fingerprint, 1),
    confirm,
  );
  const apply = parsePremiumArgs([
    ...args(),
    "--apply",
    "--auth-id",
    identity.authId,
    "--profile-id",
    identity.profileId,
    "--run-id",
    identity.runId,
    "--expected-revision",
    "0",
    "--confirm",
    confirm,
  ]);
  assert.equal(apply.apply, true);
  assert.equal(apply.expected, 0);
});
test("unknown outcomes retain command references; arbitrary internal errors reveal no credentials or SQL", () => {
  const value = premiumError(new PremiumOperatorError("unknown"), operation);
  assert.equal(value.state, "unknown");
  assert.equal(value.operationId, operation);
  assert.match(value.message, /exact operation/);
  const privateValue = "PRIVATE_DATABASE_PASSWORD_NEVER_PRINT";
  const safe = premiumError(Error(privateValue), operation);
  assert.equal(safe.state, "unavailable");
  assert.equal(JSON.stringify(safe).includes(privateValue), false);
});
test("operator CLI import/help/invalid setup do not load implicit environments or leak secret inputs", () => {
  const secret = "PRIVATE_PREMIUM_SECRET_NEVER_PRINT";
  for (const argv of [
    ["scripts/manage-premium-ai.mjs", "--help"],
    ["scripts/manage-premium-ai.mjs", ...args()],
    ["scripts/manage-premium-ai.mjs", ...args(), "--sql", secret],
  ]) {
    const result = spawnSync(process.execPath, argv, {
      encoding: "utf8",
      timeout: 15000,
      env: {
        NODE_ENV: "test",
        PATH: process.env.PATH,
        PREMIUM_AI_OPERATOR_DATABASE_URL: secret,
        DATABASE_URL: secret,
        COACH_REVIEW_DATABASE_URL: secret,
      },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, argv.includes("--help") ? 0 : 1);
    assert.equal((result.stdout + result.stderr).includes(secret), false);
  }
  const imported = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "await import('./scripts/manage-premium-ai.mjs')",
    ],
    {
      encoding: "utf8",
      timeout: 15000,
      env: {
        NODE_ENV: "test",
        PATH: process.env.PATH,
        PREMIUM_AI_OPERATOR_DATABASE_URL: secret,
      },
    },
  );
  assert.equal(imported.status, 0);
  assert.equal(imported.stdout + imported.stderr, "");
});
