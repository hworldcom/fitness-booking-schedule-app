import Link from "next/link";
import {
  CalendarCheck,
  ClipboardList,
  Clock3,
  List,
  UserPlus,
} from "lucide-react";
import {
  coachBookingsHref,
  type CoachBookingsSection,
} from "@/domain/coach-bookings-navigation";

export function CoachBookingsNavigation({
  active,
  pendingCount,
  newBookingHref = coachBookingsHref("new-booking"),
  allowManagement = true,
}: {
  active: CoachBookingsSection;
  pendingCount: number | null;
  newBookingHref?: string;
  allowManagement?: boolean;
}) {
  return (
    <nav
      className="workspace-section-navigation"
      aria-label="Appointment sections"
    >
      {allowManagement && (
        <Link
          href={coachBookingsHref("types")}
          aria-current={active === "types" ? "page" : undefined}
        >
          <List size={16} aria-hidden="true" /> Appointment types
        </Link>
      )}
      <Link
        href={coachBookingsHref("sessions")}
        aria-current={active === "sessions" ? "page" : undefined}
      >
        <CalendarCheck size={16} aria-hidden="true" /> Booked appointments
      </Link>
      <Link
        href={coachBookingsHref("requests")}
        aria-current={active === "requests" ? "page" : undefined}
        aria-label={
          pendingCount === null
            ? "Appointment requests, pending count unavailable"
            : `Appointment requests, ${pendingCount} pending`
        }
      >
        <ClipboardList size={16} aria-hidden="true" /> Appointment requests
        <span className="workspace-section-count" aria-hidden="true">
          {pendingCount ?? "—"}
        </span>
      </Link>
      {allowManagement && (
        <>
          <Link
            href={newBookingHref}
            aria-current={active === "new-booking" ? "page" : undefined}
          >
            <UserPlus size={16} aria-hidden="true" /> Book a client
          </Link>
          <Link
            href={coachBookingsHref("availability")}
            aria-current={active === "availability" ? "page" : undefined}
          >
            <Clock3 size={16} aria-hidden="true" /> Availability
          </Link>
        </>
      )}
    </nav>
  );
}
