import "server-only";
import { sql } from "drizzle-orm";
import type {
  GymCommand,
  GymInvitation,
  GymWorkspace,
  PublicGymActivities,
} from "@/domain/gym-workspace";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import { withDatabaseConnection } from "@/server/db/client";

export async function gymWorkspaceRecord(tx: ActorDatabaseTransaction) {
  const [row] = await tx.execute<{ workspace: GymWorkspace | null }>(
    sql`select app.current_gym_workspace() as workspace`,
  );
  return row.workspace;
}

export async function publicGymActivitiesRecord(id: string) {
  return withDatabaseConnection(async ({ db }) => {
    const [row] = await db.execute<{ schedule: PublicGymActivities | null }>(
      sql`select app.public_gym_workspace(${id}::uuid) as schedule`,
    );
    return row.schedule;
  });
}

export async function mutateGymWorkspaceRecord(
  tx: ActorDatabaseTransaction,
  id: string,
  requestId: string,
  command: GymCommand,
) {
  await tx.execute(
    sql`select app.mutate_gym_workspace(${id}::uuid,${requestId}::uuid,${JSON.stringify(command)}::jsonb)`,
  );
}

export async function gymTeamInvitationRecord(
  tx: ActorDatabaseTransaction,
  token: string,
) {
  const [row] = await tx.execute<{ invitation: GymInvitation | null }>(
    sql`select app.current_gym_team_invitation(${token}::uuid) as invitation`,
  );
  return row.invitation;
}

export async function respondToGymInvitationRecord(
  tx: ActorDatabaseTransaction,
  token: string,
  accepted: boolean,
) {
  const [row] = await tx.execute<{ saved: boolean }>(
    sql`select app.respond_to_gym_team_invitation(${token}::uuid,${accepted}) as saved`,
  );
  return row.saved;
}
