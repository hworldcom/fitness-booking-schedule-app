import { redirect } from "next/navigation";
import { calendarDate } from "@/domain/coach-calendar";
import type { EventSearch } from "@/events/contracts";
import { legacyEventsHref } from "@/explore/event-redirect";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<EventSearch>;
}) {
  redirect(legacyEventsHref(await searchParams, calendarDate(new Date())));
}
