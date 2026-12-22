"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  GYM_INVITATION_PREFIX,
  GYM_WORKSPACE_PATH,
} from "@/domain/gym-workspace";
import { respondToGymInvitation } from "@/server/communities/gym-workspace-service";
import type { GymSaveState } from "@/app/gym-workspace/actions";

export async function respondToGymInvitationAction(
  scope: string,
  token: string,
  accepted: boolean,
): Promise<GymSaveState> {
  const result = await respondToGymInvitation(scope, token, accepted);
  if (result.status === "authorized" && result.value) {
    revalidatePath(GYM_WORKSPACE_PATH);
    redirect(accepted ? GYM_INVITATION_PREFIX + token : "/profile");
  }
  return {
    error:
      result.status === "conflict"
        ? "Your profile is already linked to this gym’s roster."
        : "This invitation could not be updated. Check that you are signed in with the invited email and the link is still valid.",
  };
}
