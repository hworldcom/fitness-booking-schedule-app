import type { GroupSession } from "@/domain/group-sessions";
import {
  eventDate,
  eventPrice,
  eventStatus,
  eventTime,
} from "./event-contract";

export function EventStatus({ session }: { session: GroupSession }) {
  return (
    <span className={`event-status event-status-${session.displayStatus}`}>
      {eventStatus(session)}
    </span>
  );
}
export function EventTerms({ session }: { session: GroupSession }) {
  return (
    <dl className="event-terms">
      {session.sessionType && (
        <div>
          <dt>Session type</dt>
          <dd>{session.sessionType.name}</dd>
        </div>
      )}
      <div>
        <dt>Date and time</dt>
        <dd>
          <time dateTime={session.startsAt}>{eventDate(session.startsAt)}</time>{" "}
          –{" "}
          {eventDate(session.startsAt, false) ===
          eventDate(session.endsAt, false)
            ? eventTime(session.endsAt)
            : eventDate(session.endsAt)}
          <small>Europe/Berlin</small>
        </dd>
      </div>
      <div>
        <dt>Training location</dt>
        <dd>
          {session.venue.name}
          <small>{session.venue.label}</small>
        </dd>
      </div>
      <div>
        <dt>Discipline</dt>
        <dd>{session.discipline}</dd>
      </div>
      <div>
        <dt>{session.status === "draft" ? "Capacity" : "Reserved seats"}</dt>
        <dd>
          {session.maximumParticipants === null
            ? `${session.participantCount} reserved · No limit`
            : `${session.participantCount} of ${session.maximumParticipants}`}
          <small>
            {session.approvedParticipantCount} individually approved
          </small>
          <small>
            {`Minimum ${session.minimumParticipants} ${session.minimumParticipants === 1 ? "participant" : "participants"}${session.status === "open" ? " approved to enable coach confirmation" : ""}`}
          </small>
        </dd>
      </div>
      <div>
        <dt>Registration and decision deadline</dt>
        <dd>
          <time dateTime={session.decisionDeadlineAt}>
            {eventDate(session.decisionDeadlineAt)}
          </time>
          <small>
            Europe/Berlin · Joining and participation approval close at this
            deadline.
          </small>
        </dd>
      </div>
      <div>
        <dt>Price</dt>
        <dd>
          {eventPrice(session.priceCents, session.priceMode)}
          <small>
            {session.priceMode === "donation"
              ? "Contribute directly to the coach at the event."
              : session.priceCents === 0
                ? "No participation fee."
                : "Pay at session. Includes required venue and participation costs. MovX does not collect or verify payment."}
          </small>
        </dd>
      </div>
    </dl>
  );
}
export function EventsUnavailable({ href }: { href: string }) {
  return (
    <section className="events-state" role="status">
      <h2>Group sessions are unavailable right now</h2>
      <p>
        MovX could not verify the current information. This does not mean there
        are no sessions or registrations.
      </p>
      <a className="button secondary" href={href}>
        Try again
      </a>
    </section>
  );
}
