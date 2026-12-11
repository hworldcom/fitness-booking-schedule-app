import "server-only";
import type postgres from "postgres";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import type { AssistantConfig } from "@/server/assistant/config";
import { assistantBudgetValue, withAssistantBudget } from "./repository";

// This is financial status only. Callers must first verify the actual actor,
// approved coach and Premium on the ordinary production connection.
export async function assistantSharedBudgetStatus(
  config: AssistantConfig,
  actor: AuthorizedActor,
  connection?: postgres.Sql,
) {
  return withAssistantBudget(
    config,
    (db) =>
      db.begin(async (tx) => {
        await tx`select set_config('app.current_auth_user_id',${actor.authUserId},true),set_config('app.current_profile_id',${actor.profileId},true),set_config('app.current_run_id',${actor.runId},true),set_config('app.current_run_role',${actor.runRole},true)`;
        const [row] = await tx`select app.current_ai_budget_status() value`;
        return assistantBudgetValue(row?.value);
      }),
    connection,
  );
}
