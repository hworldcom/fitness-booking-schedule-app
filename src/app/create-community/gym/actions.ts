"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  GYM_APPLICATION_PATH,
  gymApplicationRevision,
  gymCommunityPath,
  validateGymApplication,
} from "@/domain/gym-community";
import {
  saveGymApplication,
  setGymPublication,
} from "@/server/communities/gym-service";

export type GymActionState = Readonly<{ errors: readonly string[] }>;

type GymMutation = Awaited<ReturnType<typeof saveGymApplication>>;

function finishGymAction(result: GymMutation): GymActionState {
  if (result.status === "authorized" && result.value) {
    revalidatePath("/explore/communities");
    revalidatePath(gymCommunityPath(result.value.id));
    redirect(GYM_APPLICATION_PATH);
  }
  if (result.status === "conflict")
    return {
      errors: [
        "Your application changed. Reload the page to review the saved status before submitting again.",
      ],
    };
  if (result.status === "signed-out")
    return { errors: ["Sign in again before changing your gym application."] };
  return {
    errors: [
      "We couldn’t verify the change. Check your application status or try again.",
    ],
  };
}

export async function saveGymApplicationAction(
  scope: string,
  _previous: GymActionState,
  form: FormData,
): Promise<GymActionState> {
  const result = validateGymApplication(form);
  return result.input
    ? finishGymAction(await saveGymApplication(scope, result.input))
    : { errors: result.errors };
}

export async function setGymPublicationAction(
  scope: string,
  _previous: GymActionState,
  form: FormData,
): Promise<GymActionState> {
  const revision = gymApplicationRevision(form.get("expectedRevision"));
  const publish = form.get("publish");
  if (
    !revision ||
    (publish !== "true" && publish !== "false") ||
    form.getAll("expectedRevision").length !== 1 ||
    form.getAll("publish").length !== 1
  ) {
    return {
      errors: ["Reload your gym application before changing its visibility."],
    };
  }
  return finishGymAction(
    await setGymPublication(scope, revision, publish === "true"),
  );
}
