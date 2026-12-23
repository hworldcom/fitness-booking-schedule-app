"use server";

import { revalidatePath } from "next/cache";
import { revokeCoachAthleteSchedulingAccess } from "@/server/connections/service";

export async function revokeSchedulingAccess(
  attemptId: string,
  ownerScope: string,
) {
  const result = await revokeCoachAthleteSchedulingAccess(
    attemptId,
    ownerScope,
  );
  if (result.status !== "ready") return result.status;

  revalidatePath("/account");
  revalidatePath("/coach");
  revalidatePath("/coach/athletes");
  revalidatePath("/sessions");
  revalidatePath("/messages");
  return "saved";
}
