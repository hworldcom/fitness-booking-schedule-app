"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { GymSaveState } from "@/app/gym-workspace/actions";
import { gymCommunityPath } from "@/domain/gym-community";
import { gymClassPath, GYM_WORKSPACE_PATH } from "@/domain/gym-workspace";
import { saveGymClassReservation } from "@/server/communities/gym-workspace-service";

export async function changeGymClassReservationAction(
  scope: string,
  gymId: string,
  classId: string,
  reservationId: string,
  intent: "reserve" | "cancel",
  revision: number | null,
  priorId: string | null,
): Promise<GymSaveState> {
  const result = await saveGymClassReservation(
    scope,
    gymId,
    classId,
    reservationId,
    intent,
    revision,
    priorId,
  );
  if (result.status !== "authorized") {
    return {
      error:
        "We couldn’t verify the change. Reload the class to check your reservation before trying again.",
    };
  }
  switch (result.value) {
    case "reserved":
    case "cancelled":
    case "gym-cancelled":
      revalidatePath(gymCommunityPath(gymId));
      revalidatePath(GYM_WORKSPACE_PATH);
      revalidatePath("/sessions/groups");
      redirect(gymClassPath(gymId, classId));
    case "full":
      return {
        error:
          "This class is full. Reload the class to check for a spot later.",
      };
    case "closed":
      return { error: "This class has already started." };
    case "changed":
      return {
        error:
          "This class or your reservation changed. Reload the class before trying again.",
      };
    default:
      return {
        error:
          "This class is no longer available for this reservation. Reload the class to check its status.",
      };
  }
}
