import { redirect } from "next/navigation";
import { CommunityApplicationAccess } from "@/features/communities/application-access";
import { currentActorSnapshot } from "@/server/authorization/service";

export const metadata = { title: "Coach application" };

export default async function Page() {
  const actor = await currentActorSnapshot();
  if (actor.status === "authorized") redirect("/profile/coach");
  return <CommunityApplicationAccess kind="coach" />;
}
