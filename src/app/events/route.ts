import { redirect } from "next/navigation";
import { calendarDate } from "@/domain/coach-calendar";
import { eventSearchParams } from "@/events/queries";
import { legacyEventsHref } from "@/explore/event-redirect";

export function GET(request: Request) {
  const search = eventSearchParams(new URL(request.url).searchParams);
  redirect(legacyEventsHref(search, calendarDate(new Date())));
}
