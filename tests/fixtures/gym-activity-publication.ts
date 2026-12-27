// Loaded by the isolated coach-events browser rehearsal.
import { cookies } from "next/headers";
import type {
  GymCommand,
  GymWorkspace,
  ManagedGymAppointment,
  OwnedGymClass,
} from "@/domain/gym-workspace";
import type * as GymService from "@/server/communities/gym-workspace-service";
import { initialAuthorizationState } from "./coach-events-auth";

const gymId = "67200000-0000-4000-8000-000000000001";
const instructorId = "67200000-0000-4000-8000-000000000002";
const scope = "publication-gym-fixture";
const storage = "dev0239-publication-gym-class";
const managedCatalog = "dev0239-managed-appointment-catalog";
const managedDraft = "dev0239-managed-appointment-draft";
const linkedCoachId = "67200000-0000-4000-8000-000000000003";

async function fixtureClass(): Promise<OwnedGymClass | null> {
  const saved = (await cookies()).get(storage)?.value;
  return saved ? (JSON.parse(saved) as OwnedGymClass) : null;
}

export const currentGymWorkspace: typeof GymService.currentGymWorkspace =
  async () => {
    const { session, actor } = await initialAuthorizationState();
    if (session.status !== "signed-in" || actor.status !== "authorized")
      return { status: "signed-out" };
    const jar = await cookies();
    const managedEnabled = jar.get(managedCatalog)?.value === "1";
    const draft = jar.get(managedDraft)?.value;
    const saved = await fixtureClass();
    const workspace: GymWorkspace = {
      id: gymId,
      name: "Fixture gym",
      description: "Isolated publication test gym",
      disciplines: ["Boxing"],
      locationLabel: "Berlin",
      latitude: 52.52,
      longitude: 13.4,
      published: true,
      venueEnabled: true,
      team: [
        {
          id: instructorId,
          name: "Fixture instructor",
          revision: 1,
          status: "name-only",
          invitationId: null,
        },
      ],
      classes: saved ? [saved] : [],
      eligibleOffers: [],
      appointments: [],
      ...(managedEnabled
        ? {
            managedAppointments: draft
              ? [JSON.parse(draft) as ManagedGymAppointment]
              : [],
          }
        : {}),
    };
    const linked = {
      id: linkedCoachId,
      name: "Fixture linked coach",
      revision: 1,
      status: "linked" as const,
      invitationId: null,
    };
    return {
      status: "authorized",
      actor: {
        authUserId: session.subject,
        runRole: "member",
        profileId: session.subject,
        runId: gymId,
      },
      value: {
        workspace: managedEnabled
          ? { ...workspace, team: [...workspace.team, linked] }
          : workspace,
        scope,
        roster: [],
        actorIdentity: [
          actor.profile.slug,
          actor.demoRun.slug,
          actor.role,
        ].join(":"),
      },
    };
  };

export const saveGymWorkspace: typeof GymService.saveGymWorkspace = async (
  ownerScope,
  owningGym,
  _request,
  command: GymCommand,
) => {
  if (ownerScope !== scope || owningGym !== gymId)
    return { status: "forbidden" };
  const state = await currentGymWorkspace();
  if (state.status !== "authorized") return state;
  if (command.action === "managed-appointment-draft") {
    const catalog = state.value?.workspace.managedAppointments;
    if (!catalog || command.memberId !== linkedCoachId)
      return { status: "invalid" };
    const existing = catalog.find(({ id }) => id === command.id);
    if ((existing?.revision ?? 0) !== command.revision)
      return { status: "conflict" };
    const draft: ManagedGymAppointment = {
      id: command.id,
      name: command.name,
      description: command.description,
      durationMinutes: command.durationMinutes,
      amountCents: command.amountCents,
      memberId: command.memberId,
      coachName: "Fixture linked coach",
      assignmentActive: true,
      weeklyWindows: command.weeklyWindows,
      dateOverrides: command.dateOverrides,
      revision: command.revision + 1,
      published: false,
    };
    (await cookies()).set(managedDraft, JSON.stringify(draft), {
      path: "/",
      httpOnly: true,
    });
    return { status: "authorized", actor: state.actor, value: undefined };
  }
  if (command.action !== "class") return { status: "invalid" };
  const existing = await fixtureClass();
  if ((existing?.revision ?? 0) !== command.revision)
    return { status: "conflict" };
  const saved: OwnedGymClass = {
    id: command.id,
    name: command.name,
    kind: command.kind,
    description: command.description,
    instructorId: command.instructorId,
    instructor: "Fixture instructor",
    startsAt: "2027-08-20T16:00:00Z",
    durationMinutes: command.durationMinutes,
    amountCents: command.amountCents,
    capacity: command.capacity,
    published: command.published,
    revision: command.revision + 1,
  };
  (await cookies()).set(storage, JSON.stringify(saved), {
    path: "/",
    httpOnly: true,
  });
  return { status: "authorized", actor: state.actor, value: undefined };
};

export const gymClassBooking: typeof GymService.gymClassBooking = async (
  id,
  classId,
) => {
  const state = await currentGymWorkspace();
  const saved = await fixtureClass();
  if (
    state.status !== "authorized" ||
    !state.value ||
    id !== gymId ||
    saved?.id !== classId ||
    !saved.published
  )
    return { status: "not-found" };
  return {
    status: "authorized",
    actor: state.actor,
    value: {
      scope,
      actorIdentity: state.value.actorIdentity,
      detail: {
        ...saved,
        gymId,
        gymName: "Fixture gym",
        location: "Berlin",
        isPublic: true,
        spotsLeft: saved.capacity ?? 0,
        canReserve: true,
        canCancel: false,
        reservation: null,
      },
    },
  };
};
