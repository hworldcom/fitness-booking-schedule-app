import { notFound, redirect } from "next/navigation";
import { gymChatHref, gymChatTarget } from "@/domain/gym-chat";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const target = gymChatTarget(id, undefined);
  if (!target) notFound();
  redirect(gymChatHref(target.gymId));
}
