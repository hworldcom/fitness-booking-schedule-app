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
import { saveGymWorkspace } from "@/server/communities/gym-workspace-service";

export type GymSaveState = Readonly<{ error: string | null }>;

export async function saveGymWorkspaceAction(
  scope: string,
  gymId: string,
  requestId: string,
  view: GymView,
  _previous: GymSaveState,
  form: FormData,
): Promise<GymSaveState> {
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
      };
  }
}
