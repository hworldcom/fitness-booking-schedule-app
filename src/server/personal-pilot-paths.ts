import { safeReturnTo } from "@/auth/return-to";
import {
  PERSONAL_BOOKINGS_PATH,
  PERSONAL_START_PATH,
  type PersonalPilot,
} from "./personal-pilot-config";

export function isPersonalBookingPath(path: string) {
  return /^\/sessions(?:\/(?:groups|calendar|routine|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}))?$/.test(
    path,
  );
}

export function personalReturnTo(value: string | null, pilot: PersonalPilot) {
  const safe = safeReturnTo(value, pilot.personal);
  return isPersonalBookingPath(new URL(safe, pilot.personal).pathname)
    ? safe
    : PERSONAL_BOOKINGS_PATH;
}

export function personalStartUrl(pilot: PersonalPilot, returnTo: string) {
  const start = new URL(PERSONAL_START_PATH, pilot.personal);
  start.searchParams.set("returnTo", personalReturnTo(returnTo, pilot));
  return start;
}
