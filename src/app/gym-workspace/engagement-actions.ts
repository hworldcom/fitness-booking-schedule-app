"use server";

import { revalidatePath } from "next/cache";
import { gymCommunityPath } from "@/domain/gym-community";
import { GYM_WORKSPACE_PATH } from "@/domain/gym-workspace";
import {
  changeGymCommunity,
  sendGymMessage,
} from "@/server/communities/gym-engagement";

export type GymEngagementState = { error: string | null; saved?: boolean };

function feedback(status: string): GymEngagementState {
  if (status === "saved") return { error: null, saved: true };
  if (status === "actor-changed" || status === "signed-out")
    return {
      error:
        "Your signed-in account changed. Reload this page before trying again.",
    };
  if (status === "invalid")
    return { error: "Check the information you entered and try again." };
  if (status === "conflict")
    return { error: "This changed. Reload the page to see the current state." };
  return {
    error:
      "We couldn’t verify the change. Reload the page to check what was saved.",
  };
}

export async function gymCommunityAction(
  input: Parameters<typeof changeGymCommunity>[0],
) {
  const status = await changeGymCommunity(input);
  if (status === "saved") {
    revalidatePath(gymCommunityPath(input.id));
    revalidatePath(GYM_WORKSPACE_PATH);
    revalidatePath("/my-communities");
  }
  return feedback(status);
}

export async function gymMessageAction(
  input: Omit<Parameters<typeof sendGymMessage>[0], "body">,
  _state: GymEngagementState,
  form: FormData,
) {
  const status = await sendGymMessage({ ...input, body: form.get("message") });
  if (status === "saved") {
    revalidatePath(GYM_WORKSPACE_PATH);
    revalidatePath(`${gymCommunityPath(input.id)}/messages`);
  }
  return feedback(status);
}
