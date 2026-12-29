import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { calendarDate } from "@/domain/coach-calendar";
import { gymClassCalendar } from "@/domain/gym-class-calendar";
import { gymCommunityPath } from "@/domain/gym-community";
import type { PublicGymClass } from "@/domain/gym-workspace";
import { GymScheduleClassRow } from "./gym-listing";

const weekday = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  timeZone: "UTC",
});
const month = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dateLabel = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "full",
  timeZone: "UTC",
});
const civilDate = (date: string) => new Date(`${date}T12:00:00Z`);

export function GymClassSchedule({
  gymId,
  gymName,
  classes,
  profilePath = gymCommunityPath(gymId),
  date,
  showAll,
}: {
  gymId: string;
  gymName: string;
  classes: readonly PublicGymClass[];
  profilePath?: string;
  date?: string | string[];
  showAll: boolean;
}) {
  const anchor = "#gym-classes";
  const dateHref = (day: string) => `${profilePath}?date=${day}${anchor}`;
  const calendar = gymClassCalendar(classes, date, calendarDate(new Date()));
  const rows = showAll ? classes : calendar.classes;
  return (
    <section className="gym-class-schedule" aria-labelledby="gym-classes">
      <div className="gym-class-schedule-heading">
        <h2 id="gym-classes" tabIndex={-1}>
          Schedule
        </h2>
        {classes.length > 0 && (
          <Link
            className="gym-schedule-mode"
            prefetch={false}
            href={
              showAll
                ? dateHref(calendar.date)
                : `${profilePath}?classes=all&date=${calendar.date}${anchor}`
            }
          >
            {showAll ? "Back to calendar" : "See all classes"}
          </Link>
        )}
      </div>
      {!showAll && classes.length > 0 && (
        <>
          <nav className="gym-week-calendar" aria-label="Class calendar">
            <div className="gym-calendar-header">
              <p className="gym-calendar-month">
                {month.formatRange(
                  civilDate(calendar.firstDay),
                  civilDate(calendar.lastDay),
                )}
              </p>
              <div className="gym-calendar-weeks">
                <CalendarArrow
                  date={calendar.previous}
                  label="Previous week"
                  href={dateHref}
                />
                <CalendarArrow
                  date={calendar.next}
                  label="Next week"
                  href={dateHref}
                />
              </div>
            </div>
            <div className="gym-calendar-days">
              {calendar.days.map(({ date: day, count }) => (
                <Link
                  key={day}
                  href={dateHref(day)}
                  prefetch={false}
                  className="gym-calendar-day"
                  aria-current={calendar.date === day ? "date" : undefined}
                  aria-label={`${dateLabel.format(civilDate(day))}, ${count} ${count === 1 ? "class" : "classes"}`}
                >
                  <span>{weekday.format(civilDate(day))}</span>
                  <strong>{Number(day.slice(8))}</strong>
                  <span
                    className="gym-calendar-dot"
                    data-has-class={count > 0}
                    aria-hidden="true"
                  />
                </Link>
              ))}
            </div>
          </nav>
          <div className="gym-class-selected-date">
            <h3>{dateLabel.format(civilDate(calendar.date))}</h3>
            <span>Berlin time</span>
          </div>
        </>
      )}
      {rows.length ? (
        <ul
          className="gym-schedule-classes"
          aria-label={
            showAll ? "Upcoming gym classes" : "Classes on selected date"
          }
        >
          {rows.map((item) => (
            <GymScheduleClassRow
              key={item.id}
              item={item}
              gymId={gymId}
              gymName={gymName}
              showDate={showAll}
            />
          ))}
        </ul>
      ) : (
        <p>
          {classes.length
            ? "No classes scheduled for this date."
            : "No upcoming classes."}
        </p>
      )}
    </section>
  );
}

function CalendarArrow({
  date,
  label,
  href,
}: {
  date: string | null;
  label: "Previous week" | "Next week";
  href: (date: string) => string;
}) {
  const Icon = label === "Previous week" ? ChevronLeft : ChevronRight;
  const arrow = <Icon size={18} aria-hidden="true" />;
  return date ? (
    <Link
      className="gym-calendar-arrow"
      href={href(date)}
      prefetch={false}
      aria-label={label}
    >
      {arrow}
    </Link>
  ) : (
    <button
      className="gym-calendar-arrow"
      type="button"
      disabled
      aria-label={label}
    >
      {arrow}
    </button>
  );
}
