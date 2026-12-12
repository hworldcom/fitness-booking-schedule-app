import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { assertLocalSupabaseConfiguration } from "./lib/local-supabase-project.mjs";
import {
  parseUsageReportArgs,
  usageReportSql,
  formatUsageReport,
} from "./lib/ai-usage-report.mjs";

export function main(args = process.argv.slice(2), run = execFileSync) {
  try {
    const input = parseUsageReportArgs(args);
    if (input.help) {
      console.log(
        "Read-only owner AI usage report. --target local|shared --month YYYY-MM. Shared means the single hosted dev financial authority used by local/UAT/production. Requires Supabase CLI owner access and installed/activated MOV-376; no OpenAI Admin API key. Never reports a failed read as zero usage.",
      );
      return 0;
    }
    assertLocalSupabaseConfiguration(
      readFileSync("supabase/config.toml", "utf8"),
    );
    const target =
      input.target === "shared"
        ? ["--linked", "--project-ref", "mdzidiqosxbghmfyxphb"]
        : ["--local"];
    const result = JSON.parse(
      run(
        "node_modules/.bin/supabase",
        [
          "db",
          "query",
          ...target,
          usageReportSql(input.month),
          "--output",
          "json",
        ],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 60000,
          maxBuffer: 1048576,
        },
      ),
    );
    if (!Array.isArray(result.rows) || result.rows.length !== 1)
      throw Error("unavailable");
    console.log(
      JSON.stringify(formatUsageReport(result.rows[0].report), null, 2),
    );
    return 0;
  } catch {
    console.error(
      "AI usage report unavailable. Check arguments, owner access and USD migration/activation. No zero-spend result was inferred.",
    );
    return 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main();
