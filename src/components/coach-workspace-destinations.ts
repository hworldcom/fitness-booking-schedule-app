import { CalendarClock, CalendarDays, UsersRound } from "lucide-react";
import { COACH_CALENDAR_HREF } from "@/domain/coach-workspace";

export const COACH_WORKSPACE_DESTINATIONS = Object.freeze([
  {
    id: "schedule",
    label: "Calendar",
    href: COACH_CALENDAR_HREF,
    Icon: CalendarClock,
  },
  {
    id: "bookings",
    label: "Bookings",
    href: "/coach?view=bookings",
    Icon: CalendarDays,
  },
  {
    id: "athletes",
    label: "My athletes",
    href: "/coach/athletes",
    Icon: UsersRound,
  },
  { id: "events", label: "Events", href: "/coach/events", Icon: UsersRound },
] as const);
