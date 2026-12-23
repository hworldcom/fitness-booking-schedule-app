import "server-only";
import { sql } from "drizzle-orm";
import type {
  CoachGymClass,
  GymClass,
  GymClassBooking,
  GymClassHistory,
  GymCommand,
  GymInvitation,
  GymWorkspace,
  PublicGymActivities,
  PublicGymInstructor,
} from "@/domain/gym-workspace";
import { isPublicCoachPortraitUrl } from "@/domain/profile-images";
import type { CoachPortraitReference } from "@/profile-images/contracts";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import { withDatabaseConnection } from "@/server/db/client";
import { profileImageStorage } from "@/server/storage/profile-images";

type GymClassWithPortraitReference = GymClass & {
  coach?: Omit<PublicGymInstructor, "portraitUrl"> & {
    portrait: CoachPortraitReference | null;
  };
};
type GymActivitiesRecord = Omit<PublicGymActivities, "classes"> & {
  classes: readonly GymClassWithPortraitReference[];
};

export async function gymWorkspaceRecord(tx: ActorDatabaseTransaction) {
  const [row] = await tx.execute<{ workspace: GymWorkspace | null }>(
    sql`select app.current_gym_workspace() as workspace`,
  );
  return row.workspace;
}

export async function publicGymActivitiesRecord(
  id: string,
): Promise<PublicGymActivities | null> {
  return withDatabaseConnection(async ({ db }) => {
    const [row] = await db.execute<{ schedule: GymActivitiesRecord | null }>(
      sql`select app.public_gym_workspace(${id}::uuid) as schedule`,
    );
    if (!row.schedule) return null;
    return {
      appointments: row.schedule.appointments,
      events: row.schedule.events,
      classes: row.schedule.classes.map(({ coach, ...item }) => {
        if (!coach) return item;
        const portraitUrl = profileImageStorage.publicPortraitUrl(
          coach.portrait,
        );
        return {
          ...item,
          coach: {
            slug: coach.slug,
            displayName: coach.displayName,
            portraitUrl: isPublicCoachPortraitUrl(portraitUrl)
              ? portraitUrl
              : null,
          },
        };
      }),
    };
  });
}

export async function publicCoachGymClassRecords(profileId: string) {
  return withDatabaseConnection(async ({ db }) => {
    const rows = await db.execute<{ value: CoachGymClass }>(
      sql`select value from app.public_coach_gym_classes(${profileId}::uuid) value`,
    );
    return rows.map(({ value }) => value);
  });
}

export async function mutateGymWorkspaceRecord(
  tx: ActorDatabaseTransaction,
  id: string,
  requestId: string,
  command: GymCommand,
) {
  await tx.execute(
    command.action === "class" || command.action === "cancel-class"
      ? sql`select app.mutate_owned_gym_class(${id}::uuid,${requestId}::uuid,${JSON.stringify(command)}::jsonb)`
      : sql`select app.mutate_gym_workspace(${id}::uuid,${requestId}::uuid,${JSON.stringify(command)}::jsonb)`,
  );
}

export async function gymClassDetailRecord(
  gymId: string,
  classId: string,
  tx?: ActorDatabaseTransaction,
) {
  const query = sql`select app.gym_class_booking_detail(${gymId}::uuid,${classId}::uuid) as detail`;
  if (tx) {
    const [row] = await tx.execute<{ detail: GymClassBooking | null }>(query);
    return row.detail;
  }
  return withDatabaseConnection(async ({ db }) => {
    const [row] = await db.execute<{ detail: GymClassBooking | null }>(query);
    return row.detail;
  });
}

export async function gymClassReservationRecord(
  tx: ActorDatabaseTransaction,
  gymId: string,
  classId: string,
  reservationId: string,
  intent: "reserve" | "cancel",
  revision: number | null,
  priorId: string | null,
) {
  const [row] = await tx.execute<{ outcome: string }>(
    sql`select app.change_gym_class_reservation(${gymId}::uuid,${classId}::uuid,${reservationId}::uuid,
      ${intent},${revision}::integer,${priorId}::uuid) as outcome`,
  );
  return row.outcome;
}

export async function gymClassRosterRecord(
  tx: ActorDatabaseTransaction,
  gymId: string,
  classId: string,
) {
  const [row] = await tx.execute<{
    roster: { id: string; name: string }[] | null;
  }>(
    sql`select app.owned_gym_class_roster(${gymId}::uuid,${classId}::uuid) as roster`,
  );
  return row.roster;
}

export async function gymClassHistoryRecord(
  tx: ActorDatabaseTransaction,
  after: string | null,
) {
  const [row] = await tx.execute<{ history: GymClassHistory | null }>(
    sql`select app.current_gym_class_bookings(${after}::uuid) as history`,
  );
  return row.history;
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
