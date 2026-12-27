"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { gymCommunityPath } from "@/domain/gym-community";
import {
  GYM_VIEWS,
  GYM_WORKSPACE_PATH,
  gymClassPath,
  gymWorkspacePath,
  readGymCommand,
  type GymView,
} from "@/domain/gym-workspace";
import { currentGymWorkspace, saveGymWorkspace } from "@/server/communities/gym-workspace-service";

export type GymSaveState = Readonly<{
  error: string | null;
  photoRevision?: number;
  retryPhotos?: boolean;
  location?: string;
}>;

export async function saveGymWorkspaceAction(
  scope: string,
  gymId: string,
  requestId: string,
  view: GymView,
  publishClassId: string | null,
  _previous: GymSaveState,
  form: FormData,
): Promise<GymSaveState> {
  const operation = form.get("operation");
  const isNew = form.get("revision") === "0";
  const creatingActivity = view === "activities" && operation === "class" && isNew;
  const creatingAppointment = view === "appointments" && isNew &&
    (operation === "appointment" || operation === "managed-appointment-draft");
  const photoStage = (creatingActivity || creatingAppointment) && form.get("photoStage") === "yes";
  const saveDraft = creatingActivity && form.get("submission") === "draft";
  const publishWithPhotos = form.get("finishPhotos") === "yes";
  if (photoStage || saveDraft) form.set("published", "false");
  const validated = readGymCommand(form);
  if ("error" in validated) return validated;
  const result = await saveGymWorkspace(
    scope,
    gymId,
    requestId,
    validated.command,
  );
  switch (result.status) {
    case "authorized":
      if (photoStage && "id" in validated.command) {
        const { id, action } = validated.command;
        const current = await currentGymWorkspace(undefined, action === "managed-appointment-draft").catch(() => null);
        const workspace = current?.status === "authorized" && current.value?.scope === scope
          ? current.value.workspace
          : null;
        const list = action === "class" ? workspace?.classes
          : action === "appointment" ? workspace?.appointments
          : workspace?.managedAppointments;
        const draft = workspace?.id === gymId && list?.find((item) => item.id === id);
        if (!draft || draft.published || ("cancelledAt" in draft && draft.cancelledAt) || draft.revision !== 1)
          return {
            error: "We couldn’t verify the new activity draft. Check the workspace or retry the same save.",
            retryPhotos: !draft,
          };
        return { error: null, photoRevision: draft.revision };
      }
      revalidatePath(GYM_WORKSPACE_PATH);
      revalidatePath(gymCommunityPath(gymId));
      revalidatePath("/explore");
      if (
        validated.command.action === "class" ||
        validated.command.action === "cancel-class"
      ) {
        revalidatePath(gymClassPath(gymId, validated.command.id));
        revalidatePath("/sessions/groups");
      }
      if (creatingActivity && validated.command.action === "class" && !validated.command.published) {
        redirect(`${gymWorkspacePath("activities", gymId)}&edit=${validated.command.id}`);
      }
      if (
        validated.command.action === "class" &&
        validated.command.published &&
        validated.command.id === publishClassId
      ) {
        const location = `${gymWorkspacePath("activities", gymId)}&published=${publishClassId}`;
        if (publishWithPhotos) return { error: null, location };
        redirect(location);
      }
      if (validated.command.action === "appointment" && publishWithPhotos) {
        revalidatePath(`${gymCommunityPath(gymId)}/appointments/${validated.command.id}`);
        return { error: null, location: gymWorkspacePath("appointments", gymId) };
      }
      if (validated.command.action === "managed-appointment-draft") {
        redirect(gymWorkspacePath("appointments", gymId));
      }
      redirect(gymWorkspacePath(GYM_VIEWS.includes(view) ? view : "settings"));
    case "conflict":
      return {
        error:
          validated.command.action === "class"
            ? "Reload the activity to check its latest details. Confirmed reservations protect times, prices, instructors and event descriptions."
            : "This item changed. Reload the page before trying again.",
      };
    case "invalid":
      return {
        error:
          validated.command.action === "class"
            ? "Review the activity details. Choose a future start time in Berlin that occurs only once."
            : validated.command.action === "managed-appointment-draft"
              ? "Review the appointment details, linked coach, and availability."
              : "Review these details and try again.",
      };
    case "signed-out":
    case "forbidden":
      return {
        error: "Sign in with the approved gym owner’s account to make changes.",
      };
    default:
      return {
        error:
          "We couldn’t verify the change. Reload the workspace to check what was saved.",
        ...(photoStage ? { retryPhotos: true } : {}),
      };
  }
}
