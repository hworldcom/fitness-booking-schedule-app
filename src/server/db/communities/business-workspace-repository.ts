import "server-only";
import { sql } from "drizzle-orm";
import type {
  AssignedGymClasses,
  GymBusinessWorkspace,
} from "@/domain/business-workspaces";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";

export async function gymWorkspaceEntries(
  transaction: ActorDatabaseTransaction,
  after: string | null,
) {
  return transaction.execute<GymBusinessWorkspace>(sql`
    select 'gym' as kind, gym_id as id, gym_name as name, workspace_role as role
    from app.current_gym_workspace_entries(${after}::uuid)
    order by gym_id
  `);
}

export async function assignedGymClassesRecord(
  transaction: ActorDatabaseTransaction,
  gymId: string,
) {
  const [row] = await transaction.execute<{ value: AssignedGymClasses | null }>(
    sql`select app.current_assigned_gym_classes(${gymId}::uuid) as value`,
  );
  return row.value;
}
