import {
  CalendarClock,
  CalendarDays,
  Megaphone,
  Settings,
  UsersRound,
} from "lucide-react";
import {
  COACH_APPOINTMENT_TYPES_HREF,
  COACH_CALENDAR_HREF,
  COACH_MARKETING_HREF,
  COACH_SETTINGS_HREF,
} from "@/domain/coach-workspace";

export const COACH_WORKSPACE_DESTINATIONS = Object.freeze([
  {
    id: "events",
    label: "Activities",
    href: "/coach/events",
    Icon: UsersRound,
  },
  {
    id: "schedule",
    label: "Calendar",
    href: COACH_CALENDAR_HREF,
    Icon: CalendarClock,
  },
  {
    id: "bookings",
    label: "Appointments",
    href: COACH_APPOINTMENT_TYPES_HREF,
    Icon: CalendarDays,
  },
  {
    id: "athletes",
    label: "Customers",
    href: "/coach/athletes",
    Icon: UsersRound,
  },
  {
    id: "marketing",
    label: "Marketing",
    href: COACH_MARKETING_HREF,
    Icon: Megaphone,
  },
  {
    id: "settings",
    label: "Settings",
    href: COACH_SETTINGS_HREF,
    Icon: Settings,
  },
] as const);
