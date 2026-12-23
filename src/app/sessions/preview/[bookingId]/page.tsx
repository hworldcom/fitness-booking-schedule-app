import { notFound, redirect } from "next/navigation";
import { sessionUuid } from "@/domain/session-types";

export default async function Page({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const { bookingId } = await params;
  if (!sessionUuid(bookingId)) notFound();
  redirect(`/sessions/${bookingId}`);
}
