import "server-only";
import { sql } from "drizzle-orm";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import { AssistantError } from "@/server/assistant/contracts";
import {
  ActorContextRejectedError,
  type ActorDatabaseTransaction,
} from "../authorization/repository";
import { assistantBudgetValue, assistantPremiumValue } from "./repository";

// Called only inside the existing validated, transaction-local actor boundary.
// Keep the same owner/dataset joins as the general projection, with no display
// or portrait data, and fetch the existing authority functions in one statement.
export async function currentSpeechAccess(
  tx: ActorDatabaseTransaction,
  actor: AuthorizedActor,
  readiness: boolean,
) {
  const rows = await tx.execute<{
    role: unknown;
    is_demo: unknown;
    application_status: unknown;
    premium: unknown;
    budget: unknown;
  }>(sql`
    select participant.role, coach.is_demo, application.status application_status,
      app.current_premium_ai_access() premium,
      ${readiness ? sql`app.current_ai_budget_status()` : sql`null::jsonb`} budget
    from app.profiles profile
    join app.demo_run_participants participant
      on participant.profile_id = profile.id and participant.run_id = ${actor.runId}::uuid
    join app.demo_runs dataset on dataset.id = participant.run_id
    left join app.coach_profiles coach
      on coach.profile_id = profile.id and coach.run_id = dataset.id
    left join app.coach_applications application on application.profile_id = profile.id
    where profile.id = ${actor.profileId}::uuid and dataset.id = ${actor.runId}::uuid
  `);
  const row = rows[0];
  if (rows.length !== 1 || !row || row.role !== actor.runRole)
    throw new ActorContextRejectedError();
  if (
    ![null, true, false].includes(row.is_demo as null | boolean) ||
    (row.application_status !== null &&
      !["pending", "approved", "rejected", "suspended"].includes(
        row.application_status as string,
      ))
  )
    throw new AssistantError("unavailable");
  return {
    coachStatus:
      row.is_demo === true
        ? "demo"
        : ((row.application_status as string | null) ?? "not-applied"),
    premium: assistantPremiumValue(row.premium),
    ...(readiness
      ? { budgetState: assistantBudgetValue(row.budget).state }
      : {}),
  };
}
