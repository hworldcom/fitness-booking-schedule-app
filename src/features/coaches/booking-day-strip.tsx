"use client";

import { publicScheduleDateLabel } from "./public-schedule-model";

const shortWeekday = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  timeZone: "UTC",
});

export function BookingDayLabel({
  date,
  hasTimes,
}: {
  date: string;
  hasTimes?: boolean;
}) {
  return (
    <>
      <span>{shortWeekday.format(new Date(`${date}T12:00:00Z`))}</span>
      <strong>{Number(date.slice(8))}</strong>
      <span
        className="booking-day-dot"
        data-available={hasTimes}
        aria-hidden="true"
      />
    </>
  );
}

export function BookingDayStrip({
  dates,
  activeDate,
  counts,
  countLabel = "available",
  onSelect,
  disabled,
}: {
  dates: readonly string[];
  activeDate: string;
  counts?: ReadonlyMap<string, number>;
  countLabel?: string;
  onSelect: (date: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="booking-day-strip" role="group" aria-label="Choose a day">
      {dates.map((date) => {
        const count = counts?.get(date) ?? 0;
        const label = publicScheduleDateLabel(date);
        return (
          <button
            type="button"
            className="booking-day"
            key={date}
            aria-pressed={date === activeDate}
            aria-label={counts ? `${label}: ${count} ${countLabel}` : label}
            disabled={disabled}
            onClick={() => onSelect(date)}
          >
            <BookingDayLabel date={date} hasTimes={count > 0} />
          </button>
        );
      })}
    </div>
  );
}
