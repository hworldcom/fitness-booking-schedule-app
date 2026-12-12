// MOV-376: owner-only aggregates, not provider invoice reconciliation.
export function parseUsageReportArgs(args) {
  if (args.length === 1 && args[0] === "--help") return { help: true };
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    if (
      !["--target", "--month"].includes(key) ||
      key in values ||
      typeof args[i + 1] !== "string"
    )
      throw Error("invalid-arguments");
    values[key] = args[i + 1];
  }
  if (
    !["local", "shared"].includes(values["--target"]) ||
    !/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(values["--month"] ?? "")
  )
    throw Error("invalid-arguments");
  return { target: values["--target"], month: values["--month"] };
}
export function usageReportSql(month) {
  if (!/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month)) throw Error("invalid-month");
  return `begin isolation level repeatable read read only;
set local statement_timeout='30s';
select jsonb_build_object('period','${month}',
  'activeCurrency',(select currency from app.ai_budget_currency_control where singleton),
  'usage',app.ai_budget_usd_totals('${month}-01'::date)) report;
rollback;`;
}
const decimal = (n) => {
  if (typeof n !== "string" || !/^[0-9]{1,20}$/.test(n))
    throw Error("invalid-amount");
  const value = BigInt(n);
  return `${value / 1000000000n}.${String(value % 1000000000n).padStart(9, "0")}`;
};
export function formatUsageReport(row) {
  const usage = row?.usage;
  if (
    row?.activeCurrency !== "USD" ||
    usage?.currency !== "USD" ||
    usage.limitNanoUsd !== "5000000000" ||
    !/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(row.period ?? "") ||
    !Number.isSafeInteger(usage.unsettledAttempts) ||
    usage.unsettledAttempts < 0
  )
    throw Error("usd-accounting-not-active-or-invalid");
  return {
    period: row.period,
    timeZone: "Europe/Berlin",
    currency: "USD",
    source:
      "Application usage estimate at pinned rates; not an OpenAI cost export",
    excludes: ["VAT", "currency conversion", "payment fees"],
    limitUsd: decimal(usage.limitNanoUsd),
    settledEstimateUsd: decimal(usage.spentNanoUsd),
    reservedUsd: decimal(usage.reservedNanoUsd),
    carriedAllowanceUsd: decimal(usage.carryoverNanoUsd),
    remainingUsd: decimal(usage.remainingNanoUsd),
    unsettledAttempts: usage.unsettledAttempts,
  };
}
