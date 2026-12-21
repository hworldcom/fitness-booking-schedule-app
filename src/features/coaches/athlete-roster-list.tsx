"use client";
import Link from "next/link";
import {
  coachAthleteHref,
  type CoachAthlete,
  type CoachCustomer,
} from "@/domain/coach-athletes";
import { ConnectionAvatar } from "@/features/connections/connection-avatar";

export function athleteSessionDate(athlete: CoachAthlete) {
  const date = athlete.lastSessionAt ?? athlete.nextSessionAt;
  if (!date) return "No sessions yet";
  const label = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(date));
  return athlete.lastSessionAt ? label : `Next: ${label}`;
}
export function CoachAthleteRosterList({
  athletes,
  busy,
  mayInitiate,
  externalOnly,
}: {
  athletes: readonly CoachCustomer[];
  busy: boolean;
  mayInitiate: boolean;
  externalOnly: boolean;
}) {
  return (
    <div className="coach-athlete-roster-list">
      <div className="coach-athlete-roster-columns" aria-hidden="true">
        <span>Name</span>
        <span>Customer type</span>
        <span>Last session</span>
        <span />
      </div>
      {athletes.length === 0 && (
        <p className="coach-athlete-roster-empty">No customers in this view.</p>
      )}
      {athletes.map((athlete) => {
        const href =
          externalOnly && athlete.externalClientId
            ? `/coach/athletes/external/${athlete.externalClientId}`
            : athlete.rosterRelationship
              ? coachAthleteHref(athlete)
              : null;
        const customerTypes = [
          athlete.externalClientId ? "External customer" : null,
          athlete.attendee ? "Attendee" : null,
          athlete.follower ? "Community follower" : null,
          athlete.communityMember ? "Community member" : null,
        ].filter(Boolean);
        return (
          <article
            className="coach-athlete-roster-row"
            key={athlete.key}
            aria-label={athlete.name}
          >
            <div className="coach-athlete-roster-person">
              <ConnectionAvatar
                name={athlete.name}
                imageUrl={athlete.connection?.athleteAvatarUrl ?? null}
              />
              {href ? (
                <Link
                  href={href}
                  prefetch={false}
                  aria-disabled={busy || undefined}
                  onClick={(event) => {
                    if (busy) event.preventDefault();
                  }}
                >
                  {athlete.name}
                </Link>
              ) : (
                <strong>{athlete.name}</strong>
              )}
            </div>
            <div className="coach-athlete-roster-statuses">
              {(customerTypes.length ? customerTypes : ["MovX customer"]).map(
                (label) => (
                  <span className="coach-athlete-roster-status" key={label}>
                    {label}
                  </span>
                ),
              )}
            </div>
            <span className="coach-athlete-roster-date">
              {athlete.lastSessionAt && (
                <span className="coach-athlete-roster-date-label">Last: </span>
              )}
              {athleteSessionDate(athlete)}
            </span>
            <div className="coach-athlete-roster-actions">
              {athlete.status === "external" && mayInitiate && (
                <Link
                  className="button secondary"
                  href={`/coach/athletes/external/${athlete.externalClientId}#external-athlete-invitation`}
                  prefetch={false}
                  aria-disabled={busy || undefined}
                  onClick={(event) => {
                    if (busy) event.preventDefault();
                  }}
                >
                  Invite
                </Link>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
