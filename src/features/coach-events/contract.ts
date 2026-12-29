import { berlinLocalInput } from "@/domain/berlin-time";
import type { GroupSession } from "@/domain/group-sessions";
import type { DraftValues } from "@/events/owner-form";

export function draftValues(session?: GroupSession): DraftValues {
  return {
    title: session?.title ?? "",
    description: session?.description ?? "",
    discipline: session?.discipline ?? "",
    intendedLevel: session?.intendedLevel ?? "All levels",
    locationId: session?.venue.id ?? "",
    startsAt: session ? berlinLocalInput(session.startsAt) : "",
    endsAt: session ? berlinLocalInput(session.endsAt) : "",
    decisionDeadlineAt: session
      ? berlinLocalInput(session.decisionDeadlineAt)
      : "",
    minimumParticipants: String(session?.minimumParticipants ?? 2),
    maximumParticipants:
      session?.maximumParticipants === null
        ? "unlimited"
        : String(session?.maximumParticipants ?? 10),
    price: session ? (session.priceCents / 100).toFixed(2) : "0.00",
    ...(session?.priceMode ? { priceMode: session.priceMode } : {}),
    ...(session?.audience ? { audience: session.audience } : {}),
    ...(session?.recurrence
      ? {
          ...(session.recurrence.until ===
          berlinLocalInput(session.startsAt).slice(0, 10)
            ? { recurrenceMode: "single" }
            : {
                recurrenceMode: "weekly",
                recurrenceWeekdays: session.recurrence.weekdays.join(","),
                recurrenceUntil: session.recurrence.until,
              }),
          recurrenceLead: String(session.recurrence.deadlineHours),
        }
      : {}),
  };
}

export function ownerIssueMessage(issue: unknown): string | null {
  switch (issue) {
    case "invalid":
      return "Check all fields, minimum/capacity and the decision deadline. Use an exact EUR amount and valid, unambiguous Europe/Berlin times.";
    case "actor-changed":
      return "Your signed-in account changed. Reload before continuing; that submission changed no session.";
    case "forbidden":
      return "This account cannot perform that action. Review your current coach access and profile visibility.";
    case "schedule-conflict":
      return "This time overlaps your private availability, booking or another group. Review Schedule and Bookings, explicitly close any eligible private time, then review and retry publication.";
    case "venue-changed":
      return "The venue changed since this draft was saved. Edit and save the current active venue, then review it again.";
    case "draft-changed":
      return "This draft changed in another save. Reload and review the saved terms before publishing; your proposed fields have not been applied.";
    case "conflict":
      return "The session, roster, deadline or permissions changed. Review the current saved state before retrying.";
    case "unavailable":
      return "The result could not be verified. Review the saved session before assuming your action succeeded. Retry only after checking the current state.";
    default:
      return null;
  }
}
