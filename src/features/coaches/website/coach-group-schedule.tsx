"use client";

import Link from "next/link";
import { useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  UsersRound,
} from "lucide-react";
import { addCalendarDays, calendarDate } from "@/domain/coach-calendar";
import type { GroupSession } from "@/domain/group-sessions";
import { BookingDayStrip } from "../booking-day-strip";
import {
  publicScheduleDateLabel,
  publicScheduleTimeLabel,
} from "../public-schedule-model";

type GroupScheduleItem = Pick<
  GroupSession,
  | "slug"
  | "title"
  | "discipline"
  | "intendedLevel"
  | "startsAt"
  | "endsAt"
  | "priceCents"
  | "currency"
> & { venue: Pick<GroupSession["venue"], "name" | "label"> };

function startOfWeek(date: string) {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addCalendarDays(date, -((weekday + 6) % 7));
}

export function CoachGroupSchedule({
  sessions,
}: {
  sessions: readonly GroupScheduleItem[];
}) {
  const sessionsByDate = new Map<string, GroupScheduleItem[]>();
  for (const session of sessions) {
    const date = calendarDate(session.startsAt);
    const day = sessionsByDate.get(date) ?? [];
    day.push(session);
    sessionsByDate.set(date, day);
  }
  const availableDays = [...sessionsByDate.keys()].sort();
  const weeks = [...new Set(availableDays.map(startOfWeek))];
  const [pickedDate, setPickedDate] = useState(availableDays[0]);
  const activeWeek = Math.max(0, weeks.indexOf(startOfWeek(pickedDate)));
  const dates = Array.from({ length: 7 }, (_, index) =>
    addCalendarDays(weeks[activeWeek], index),
  );
  const date = dates.includes(pickedDate) ? pickedDate : availableDays[0];
  const onWeek = (week: number) => {
    const first = availableDays.find((day) => startOfWeek(day) === weeks[week]);
    if (first) setPickedDate(first);
  };
  const daySessions = sessionsByDate.get(date) ?? [];
  const counts = new Map(
    [...sessionsByDate].map(([day, items]) => [day, items.length]),
  );

  return (
    <div className="seven-day-schedule">
      <div className="seven-day-toolbar">
        <p className="seven-day-range">
          <CalendarDays size={17} aria-hidden="true" />
          {publicScheduleDateLabel(dates[0], true)} –{" "}
          {publicScheduleDateLabel(dates[6], true)}
        </p>
        <div
          className="seven-day-pages"
          role="group"
          aria-label="Browse group session weeks"
        >
          <button
            type="button"
            aria-label="Previous group week"
            disabled={activeWeek === 0}
            onClick={() => onWeek(activeWeek - 1)}
          >
            <ChevronLeft size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Next group week"
            disabled={activeWeek === weeks.length - 1}
            onClick={() => onWeek(activeWeek + 1)}
          >
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </div>
      </div>
      <BookingDayStrip
        dates={dates}
        activeDate={date}
        counts={counts}
        countLabel="listed"
        onSelect={setPickedDate}
      />
      <div className="booking-group-date">
        <h3 aria-live="polite">{publicScheduleDateLabel(date)}</h3>
        <span>Berlin time</span>
      </div>
      {daySessions.length ? (
        <ul className="coach-group-schedule-rows">
          {daySessions.map((session) => (
            <li key={session.slug}>
              <Link
                className="booking-session-row"
                href={`/events/${session.slug}`}
              >
                <time className="booking-row-time" dateTime={session.startsAt}>
                  {publicScheduleTimeLabel(session.startsAt)}
                </time>
                <UsersRound
                  className="booking-row-icon"
                  size={18}
                  aria-hidden="true"
                />
                <span className="booking-row-details">
                  <strong>{session.title}</strong>
                  <small>
                    {Math.round(
                      (Date.parse(session.endsAt) -
                        Date.parse(session.startsAt)) /
                        60000,
                    )}{" "}
                    min · {session.venue.name}
                  </small>
                  <small>
                    {session.discipline} · {session.intendedLevel} ·{" "}
                    {session.venue.label}
                  </small>
                </span>
                <span className="booking-row-price">
                  {session.priceCents === 0
                    ? "Free"
                    : new Intl.NumberFormat("en-GB", {
                        style: "currency",
                        currency: session.currency,
                      }).format(session.priceCents / 100) + " per person"}
                </span>
                <ChevronRight
                  className="booking-row-arrow"
                  size={16}
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="seven-day-state">
          No group sessions listed for this day.
        </p>
      )}
    </div>
  );
}
