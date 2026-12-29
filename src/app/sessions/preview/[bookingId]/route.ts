import { notFound, redirect } from "next/navigation";
import { sessionUuid } from "@/domain/session-types";
import { MY_BOOKINGS_PATH } from "@/domain/workspace-navigation";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/sessions/preview/[bookingId]">,
) {
  const { bookingId } = await params;
  if (!sessionUuid(bookingId)) notFound();
  redirect(`${MY_BOOKINGS_PATH}/${bookingId}`);
}
