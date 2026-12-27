export const COACH_GET_STARTED_HREF = "/coach/get-started";
export const COACH_CALENDAR_HREF = "/coach?view=schedule";
export const COACH_APPOINTMENT_TYPES_HREF = "/coach/session-types";
export const COACH_AVAILABILITY_HREF =
  "/coach?view=bookings&section=availability";
export const COACH_MARKETING_HREF = "/coach/marketing";
export const COACH_SETTINGS_HREF = "/coach/settings";

export type FirstSessionProgress = "complete" | "incomplete" | "unavailable";

export type CoachWorkspaceView = "schedule" | "bookings";
export type CoachWorkspaceDestination =
  CoachWorkspaceView | "athletes" | "events" | "marketing" | "settings";

export function resolveCoachWorkspaceView(
  value: string | string[] | undefined,
): CoachWorkspaceView {
  return value === "bookings" ? "bookings" : "schedule";
}

export function selectedCoachWorkspaceDestination(
  path: string,
  viewValues: readonly string[],
): CoachWorkspaceDestination | null {
  const within = (root: string) => path === root || path.startsWith(`${root}/`);
  if (within(COACH_MARKETING_HREF)) return "marketing";
  if (within(COACH_SETTINGS_HREF)) return "settings";
  if (within("/coach/events")) return "events";
  if (within("/coach/athletes")) return "athletes";
  if (within("/coach/sessions")) return "bookings";
  if (path === "/coach/bookings/new") return "bookings";
  if (within(COACH_APPOINTMENT_TYPES_HREF)) return "bookings";
  if (path !== "/coach") return null;
  return resolveCoachWorkspaceView(
    viewValues.length === 1 ? viewValues[0] : undefined,
  );
}
