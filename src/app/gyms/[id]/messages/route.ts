import { notFound, redirect } from "next/navigation";
import { gymChatHref, gymChatTarget } from "@/domain/gym-chat";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/gyms/[id]/messages">,
) {
  const { id } = await params;
  const target = gymChatTarget(id, undefined);
  if (!target) notFound();
  redirect(gymChatHref(target.gymId));
}
