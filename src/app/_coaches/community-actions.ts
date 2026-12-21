"use server";

import { revalidatePath } from "next/cache";
import {
  parseCommunityDecisionForm,
  parseCommunityMembershipForm,
  type CoachCommunityMembership,
} from "@/domain/coach-community";
import {
  coachCommunityMembership,
  decideCommunityRequest,
} from "@/server/coaches/community-service";

function refreshCommunityPages() {
  revalidatePath("/coaches/[slug]", "page");
  revalidatePath("/[handle]", "page");
  revalidatePath("/my-communities");
  revalidatePath("/coach/athletes");
  revalidatePath("/events");
}

export async function changeCoachCommunityMembership(
  _: CoachCommunityMembership,
  form: FormData,
): Promise<CoachCommunityMembership> {
  const parsed = parseCommunityMembershipForm(form);
  if (!parsed) return { status: "unavailable" };
  const result = await coachCommunityMembership(parsed.slug, parsed.command);
  if (result.status === "ready") refreshCommunityPages();
  return result;
}

export async function decideCoachCommunityRequest(
  _: string | null,
  form: FormData,
) {
  const parsed = parseCommunityDecisionForm(form);
  if (!parsed) return "unavailable";
  const result = await decideCommunityRequest(parsed);
  if (result === "saved") refreshCommunityPages();
  return result;
}
