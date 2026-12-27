import { isCanonicalUuid } from "./coach-bookings";
import {
  COACH_APPOINTMENT_TYPES_HREF,
  COACH_AVAILABILITY_HREF,
} from "./coach-workspace";

export type CoachBookingsSection =
  "types" | "sessions" | "requests" | "new-booking" | "availability";

export function coachBookingsSection(
  section: string | string[] | undefined,
  occurrence?: string | string[],
): "sessions" | "requests" | "availability" {
  if (section === "availability") return "availability";
  if (section === "requests") return "requests";
  if (section === "sessions") return "sessions";
  return typeof occurrence === "string" && isCanonicalUuid(occurrence)
    ? "requests"
    : "sessions";
}

export function coachBookingsHref(section: CoachBookingsSection) {
  if (section === "types") return COACH_APPOINTMENT_TYPES_HREF;
  if (section === "availability") return COACH_AVAILABILITY_HREF;
  return section === "new-booking"
    ? "/coach/bookings/new"
    : section === "requests"
      ? "/coach?view=bookings&section=requests"
      : "/coach?view=bookings";
}
