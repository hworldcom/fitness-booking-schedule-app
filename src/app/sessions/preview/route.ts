import { redirect } from "next/navigation";
import { MY_BOOKINGS_PATH } from "@/domain/workspace-navigation";

export function GET(request: Request) {
  const views = new URL(request.url).searchParams.getAll("view");
  redirect(
    views.length === 1 && views[0] === "requests"
      ? `${MY_BOOKINGS_PATH}#booking-requests`
      : MY_BOOKINGS_PATH,
  );
}
