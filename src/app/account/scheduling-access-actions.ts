"use server";

import { revalidatePath } from "next/cache";
import { decideCoachAthleteConnection } from "@/server/connections/service";

export async function revokeSchedulingAccess(
  attemptId: string,
  ownerScope: string,
) {
  if (typeof ownerScope !== "string" || !ownerScope || ownerScope.length > 180)
    return "invalid";

  const result = await decideCoachAthleteConnection(
    attemptId,
    "disconnect",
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
