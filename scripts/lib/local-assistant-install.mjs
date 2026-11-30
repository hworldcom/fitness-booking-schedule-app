// MOV-323: exact local cohort, not a general migration runner.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export const assistantInstallFiles = [
  "20261128000200_ai_budget.sql",
  "20261128000300_ai_budget_terms.sql",
  "20261128000400_coach_location_commands.sql",
  "20261129000100_assistant_coach_commands.sql",
];
export const assistantInstallTables = [
  "ai_budget_control",
  "ai_budget_months",
  "ai_budget_policies",
  "ai_budget_reservations",
  "ai_budget_settlements",
  "ai_budget_unknowns",
  "assistant_coach_commands",
  "coach_location_commands",
]
  .map((name) => "app." + name)
  .sort();
export const assistantBaselineHash =
  "f248b8fe93158a1254f42ecf7935b340be0dde136359c728b3e94b438ef5594c";
export const installHash = (value) =>
  createHash("sha256").update(value).digest("hex");
export const objectHash = (value) => installHash(JSON.stringify(value));
export function assertVerbatimLedger(ledger, digest) {
  assert.equal(
    objectHash(ledger),
    digest,
    "Verbatim historical ledger drift; no repair is authorized",
  );
}
export function assertPopulatedRestore(before, after, beforeAcl, afterAcl) {
  const comparable = (snapshot) => ({
    ...snapshot,
    relations: snapshot.relations.map((relation) => ({
      ...relation,
      acl: null,
    })),
  });
  assert.deepEqual(
    comparable(after),
    comparable(before),
    "Populated restore mismatch",
  );
  assert.deepEqual(
    afterAcl,
    beforeAcl,
    "Restored effective relation privileges changed",
  );
}
export function assertWorkerPorts(permitted, originalRoutines) {
  const ambient = {
    "app.valid_coach_website_content(jsonb)":
      "1200c35a8f009590d09d184ab994abf5",
    "app.valid_coach_website_text(text,integer,boolean)":
      "5e42075f811b0ed77183e24260f2bdcd",
  };
  for (const [name, hash] of Object.entries(ambient)) {
    const routine = originalRoutines.find((r) => r.name === name);
    assert.ok(
      routine &&
        !routine.security &&
        routine.volatility === "i" &&
        routine.sourceHash === hash,
      "Default PUBLIC validator must match the reviewed pure invoker definition",
    );
  }
  assert.deepEqual(
    permitted,
    [
      "app.ai_budget_policy_terms(uuid,uuid,text)",
      "app.reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint)",
      "app.settle_ai_budget(uuid,uuid,jsonb)",
      ...Object.keys(ambient),
    ].sort(),
    "Worker has unexpected application authority",
  );
}
export function parseAssistantInstallArgs(args) {
  const result = { apply: false, run: null, confirm: null };
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    assert.ok(!seen.has(key), "Duplicate installer flag");
    seen.add(key);
    if (key === "--check" || key === "--apply")
      result.apply = key === "--apply";
    else if (key === "--run" || key === "--confirm") {
      const value = args[++i];
      assert.ok(typeof value === "string", "Missing installer flag value");
      if (key === "--run") {
        assert.match(
          value,
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
        result.run = value;
      } else {
        assert.match(value, /^[0-9a-f]{64}$/);
        result.confirm = value;
      }
    } else
      assert.fail("Unknown installer flag; no target overrides are accepted");
  }
  assert.ok(!(seen.has("--check") && seen.has("--apply")), "Choose one mode");
  assert.equal(
    result.apply,
    result.confirm !== null,
    "Apply requires exact confirmation; check accepts none",
  );
  return result;
}
export function assistantHistory(ledger, sources) {
  assert.equal(sources.length, 74, "Unexpected migration source set");
  assert.deepEqual(
    sources.slice(-4).map((s) => s.file),
    assistantInstallFiles,
  );
  const baseline = ledger.filter(
    (row) => row.version < assistantInstallFiles[0].slice(0, 14),
  );
  assert.equal(baseline.length, 70, "Expected reviewed 70-entry baseline");
  assert.deepEqual(
    baseline.map((r) => r.version),
    sources.slice(0, 70).map((s) => s.file.slice(0, 14)),
  );
  assertVerbatimLedger(baseline, assistantBaselineHash);
  if (ledger.length === 70) return "baseline";
  assert.deepEqual(
    ledger,
    [
      ...baseline,
      ...sources.slice(-4).map((s) => ({
        version: s.file.slice(0, 14),
        name: s.file.slice(15, -4),
        statements: [s.source],
      })),
    ],
    "Partial, unexpected or changed cohort ledger; inspect private recovery evidence",
  );
  return "installed";
}
export function assistantConfirmation(identity, ledger, sources) {
  return objectHash({
    target: "127.0.0.1:55322/postgres",
    identity,
    ledger,
    sources: sources.map((s) => ({
      file: s.file,
      sha256: installHash(s.source),
    })),
  });
}
// Hashes include all pg_authid attributes (including password), without exposing them.
/** @param {string | null} [login] */
export function assertOriginalAuthority(before, after, login = null) {
  const allowed = login ? ["app_ai_budget_worker", login].sort() : [];
  assert.deepEqual(
    Object.keys(after.roles)
      .filter((r) => !Object.hasOwn(before.roles, r))
      .sort(),
    allowed,
    "Unexpected role additions/removals",
  );
  for (const [role, hash] of Object.entries(before.roles))
    assert.equal(after.roles[role], hash, "Original role changed: " + role);
  const prior = after.members.filter((m) => !login || m.member !== login);
  assert.deepEqual(prior, before.members, "Original role memberships changed");
  if (login) {
    const grants = after.members.filter((m) => m.member === login);
    assert.equal(grants.length, 1, "Worker requires exactly one membership");
    assert.equal(grants[0].role, "app_ai_budget_worker");
    assert.equal(grants[0].admin, false);
  }
}
