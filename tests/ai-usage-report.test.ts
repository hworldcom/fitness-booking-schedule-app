import assert from "node:assert/strict";
import test from "node:test";
import {
  parseUsageReportArgs,
  usageReportSql,
  formatUsageReport,
} from "../scripts/lib/ai-usage-report.mjs";

test("the owner report requires an explicit target and civil month, with no arbitrary SQL or project", () => {
  assert.deepEqual(
    parseUsageReportArgs(["--month", "2026-12", "--target", "shared"]),
    { target: "shared", month: "2026-12" },
  );
  for (const args of [
    [],
    ["--target", "prod", "--month", "2026-12"],
    ["--target", "shared", "--month", "2026-13"],
    ["--target", "shared", "--month", "2026-12';delete"],
    ["--target", "local", "--target", "shared", "--month", "2026-12"],
  ])
    assert.throws(() => parseUsageReportArgs(args));
  assert.match(usageReportSql("2026-12"), /repeatable read read only/);
  assert.doesNotMatch(usageReportSql("2026-12"), /update|insert|delete/i);
});
test("USD reports separate spend, reservations and carryover without floating-point rounding or private rows", () => {
  const row = {
    period: "2026-12",
    activeCurrency: "USD",
    usage: {
      currency: "USD",
      limitNanoUsd: "5000000000",
      spentNanoUsd: "359320400",
      reservedNanoUsd: "504627200",
      carryoverNanoUsd: "123260350",
      remainingNanoUsd: "4012792050",
      unsettledAttempts: 11,
    },
  };
  const result = formatUsageReport(row);
  assert.equal(result.settledEstimateUsd, "0.359320400");
  assert.equal(result.remainingUsd, "4.012792050");
  assert.equal(result.unsettledAttempts, 11);
  assert.match(result.source, /estimate/);
  assert.doesNotMatch(JSON.stringify(result), /profile|auth|requestId|policy/);
  for (const invalid of [
    { ...row, activeCurrency: "EUR" },
    { ...row, usage: null },
    { ...row, usage: { ...row.usage, spentNanoUsd: "-1" } },
    { ...row, usage: { ...row.usage, reservedNanoUsd: 0.5 } },
  ])
    assert.throws(() => formatUsageReport(invalid));
});
