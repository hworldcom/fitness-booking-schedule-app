// MOV-317: no implicit environment loading, runtime secret or live provider setup.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  parsePremiumArgs,
  premiumTarget,
  runPremiumOperator,
  premiumError,
} from "./lib/premium-ai-operator.mjs";
export async function main(argv = process.argv.slice(2), env = process.env) {
  let input;
  try {
    input = parsePremiumArgs(argv);
    if (input.help) {
      console.log(
        'Owner-only premium AI grant/revoke; default read-only dry run. Set PREMIUM_AI_OPERATOR_DATABASE_URL explicitly.\n--environment local --target host:55322/postgres --email address --enabled true|false --operation-id UUID --reason "10–500 printable characters" --operator reference\nDry run resolves exact verified account/current state and confirmation. Apply also requires --expected-revision N --auth-id UUID --profile-id UUID --run-id UUID --apply --confirm <dry-run digest>.\nRetry the same operation/payload. Historical recovery is separate from current premium and coach eligibility. No coach approval, provider activation or hosted target support.',
      );
      return 0;
    }
    const config = await readFile("supabase/config.toml", "utf8");
    const target = premiumTarget(
      env.PREMIUM_AI_OPERATOR_DATABASE_URL,
      input,
      config,
    );
    console.log(JSON.stringify(await runPremiumOperator(input, target)));
    return 0;
  } catch (error) {
    console.error(JSON.stringify(premiumError(error, input?.operation)));
    return 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await main();
