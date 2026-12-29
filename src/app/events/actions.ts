"use server";
import { headers } from "next/headers";
import { personalBookingAction } from "@/server/auth/workspace-session";
import {
  PERSONAL_POST_HEADER,
  personalPilotConfiguration,
} from "@/server/personal-pilot-config";
import { redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { parseParticipationForm } from "@/events/parsers";
import { changeGroupParticipation } from "@/server/group-sessions/participation-action";

export async function submitGroupParticipationAction(
  form: FormData,
): Promise<void> {
  const parsed = form instanceof FormData ? parseParticipationForm(form) : null;
  if (!parsed) redirect("/explore");
  const href = `/events/group-${parsed.command.args.id.replaceAll("-", "")}`;
  const pilot = personalPilotConfiguration();
  const request = pilot ? await headers() : null;
  if (
    pilot &&
    request?.get("host") === pilot.personalHost &&
    request.get(PERSONAL_POST_HEADER) === "1" &&
    parsed.command.action !== "withdraw"
  )
    redirect("/sessions/groups");
  const result = await personalBookingAction.run(true, () =>
    changeGroupParticipation(form),
  );
  if (result.status === "signed-out") redirect(signInHref(href));
  if (result.status === "joined" || result.status === "withdrawn")
    redirect(href);
  redirect(`${href}?issue=${result.status}`);
}
