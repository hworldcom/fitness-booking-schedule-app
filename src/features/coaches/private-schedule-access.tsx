"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { CalendarDays, LockKeyhole } from "lucide-react";
import { useActor } from "@/auth/client/actor-provider";
import { useAuthSession } from "@/auth/client/session-provider";
import { signInHref } from "@/auth/return-to";
import type { PrivateScheduleSummary } from "@/domain/private-schedule-summary";
import { publicScheduleActorMatches } from "./public-schedule-model";
import { coachRedirectHref } from "@/domain/coach-public-url";
import { publicScheduleDateLabel } from "./public-schedule-model";
import { BookingDayLabel } from "./booking-day-strip";

export function PrivateScheduleAccess({
  expected,
  summary,
  returnTo,
  selectedTypeId,
  selectedTypeName,
  sectionId = "private-schedule",
  children,
}: {
  expected: { subject: string; actorIdentity: string } | null;
  summary: PrivateScheduleSummary;
  returnTo: string;
  selectedTypeId?: string;
  selectedTypeName?: string;
  sectionId?: string | null;
  children?: ReactNode;
}) {
  const { session } = useAuthSession();
  const { actor } = useActor();
  if (expected && publicScheduleActorMatches(session, actor, expected))
    return children;
  const signedIn = session.status === "signed-in";
  return (
    <section
      id={sectionId ?? undefined}
      tabIndex={-1}
      className="coach-private-schedule-preview"
      aria-labelledby="private-schedule-preview-title"
    >
      <h2 id="private-schedule-preview-title">
        <CalendarDays size={18} aria-hidden="true" /> Private availability
      </h2>
      {summary.status === "ready" ? (
        <p className="coach-private-schedule-count" role="status">
          <strong>{summary.count}</strong>
          <span>
            {summary.count === 1 ? "open slot" : "open slots"}
            <br />
            in the next 7 days
          </span>
        </p>
      ) : (
        <p role="status">We couldn’t verify open slots. Please try again.</p>
      )}
      {summary.status === "ready" && (
        <nav
          className="booking-day-strip coach-private-schedule-days"
          aria-label="Open slots over the next seven days"
        >
          {summary.days.map((day) => {
            const target = coachRedirectHref(
              returnTo.split("?")[0].split("#")[0],
              {
                date: day.date,
                session: selectedTypeId,
                section: "private-schedule",
              },
            );
            return (
              <Link
                className="booking-day"
                key={day.date}
                href={signedIn ? target : signInHref(target)}
                prefetch={false}
                aria-label={`${publicScheduleDateLabel(day.date, true)}: ${day.count} open ${day.count === 1 ? "slot" : "slots"}. ${signedIn ? "Reload schedule" : "Sign in to view times"}`}
              >
                <BookingDayLabel date={day.date} hasTimes={day.count > 0} />
                <small>
                  {day.count} open {day.count === 1 ? "slot" : "slots"}
                </small>
              </Link>
            );
          })}
        </nav>
      )}
      <p>
        {selectedTypeName ? (
          <>
            Sign in to see times for <strong>{selectedTypeName}</strong>.
          </>
        ) : (
          "Sign in to see the times under each day and choose your session."
        )}
      </p>
      <Link
        className="button dark"
        href={signedIn ? returnTo : signInHref(returnTo)}
        prefetch={false}
      >
        <LockKeyhole size={16} aria-hidden="true" />
        {signedIn ? "Reload schedule" : "Sign in to view schedule"}
      </Link>
      {summary.status === "unavailable" && !signedIn && (
        <Link
          className="coach-private-schedule-retry"
          href={returnTo}
          prefetch={false}
        >
          Retry availability
        </Link>
      )}
      {summary.status === "ready" && (
        <p className="coach-website-note">
          Slots are available session start times. Booking one may affect other
          times.
        </p>
      )}
    </section>
  );
}
