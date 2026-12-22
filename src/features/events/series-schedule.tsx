import Link from "next/link";
import type { GroupSeriesOccurrence } from "@/domain/group-sessions";
import { ActivityDateStrip } from "@/features/activities/activity-date-strip";
import { eventDate, eventHref, eventTime } from "./event-contract";
import { eventSeriesDays } from "./series-days";

export function EventSeriesSchedule({
  current,
  dates,
}: {
  current: GroupSeriesOccurrence;
  dates: readonly GroupSeriesOccurrence[];
}) {
  const { days, currentDay } = eventSeriesDays(current, dates);
  if (days.length === 1 && currentDay.occurrences.length === 1) return null;
  return (
    <section
      className="activity-series"
      aria-labelledby="activity-series-heading"
    >
      {days.length > 1 ? (
        <ActivityDateStrip
          dates={days.map((day) => ({
            date: day.date,
            label: day.label,
            href: `${eventHref(day === currentDay ? current : day.occurrences[0])}#activity-series-heading`,
          }))}
          selected={currentDay.date}
        />
      ) : (
        <h2 id="activity-series-heading">Class dates</h2>
      )}
      <p className="activity-series-day">{currentDay.label} · Berlin time</p>
      <ul
        className="activity-series-times"
        aria-label="Times on the selected date"
      >
        {currentDay.occurrences.map((time) => (
          <li key={time.slug}>
            <time dateTime={time.startsAt}>
              {eventTime(time.startsAt)} –{" "}
              {eventDate(time.startsAt, false) === eventDate(time.endsAt, false)
                ? eventTime(time.endsAt)
                : eventDate(time.endsAt)}
            </time>
            {time.slug === current.slug ? (
              <span className="activity-current-time">Selected</span>
            ) : (
              <Link
                href={`${eventHref(time)}#activity-series-heading`}
                prefetch={false}
                aria-label={`View ${eventTime(time.startsAt)} class`}
              >
                View time
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
