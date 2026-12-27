"use client";

import { useId } from "react";

export const SESSION_START_TIMES = Array.from({ length: 24 }, (_, hour) =>
  String(hour).padStart(2, "0"),
).flatMap((hour) =>
  ["00", "15", "30", "45"].map((minute) => `${hour}:${minute}`),
);

export function ActivityDateTimeField({
  name,
  value,
  label,
  interactive,
  grouped = false,
  minDate,
  savedValue,
  onChange,
}: {
  name: string;
  value: string;
  label: string;
  interactive: boolean;
  grouped?: boolean;
  minDate?: string;
  savedValue?: string;
  onChange: (value: string) => void;
}) {
  const labelId = useId();
  const [date, time = ""] = value.split("T");
  const previousOffGridTime =
    value === savedValue && time && !SESSION_START_TIMES.includes(time);

  if (!interactive) {
    return (
      <label>
        {label}
        <input
          type="datetime-local"
          name={name}
          defaultValue={value}
          step={previousOffGridTime ? 60 : 900}
          required
        />
      </label>
    );
  }

  return (
    <div
      className="session-start-fields"
      role={grouped ? "group" : undefined}
      aria-labelledby={grouped ? labelId : undefined}
    >
      {grouped && <span id={labelId}>{label}</span>}
      <label>
        <span className={grouped ? "sr-only" : undefined}>{label} date</span>
        <input
          aria-label={`${label} date`}
          type="date"
          value={date}
          min={minDate}
          required
          onChange={(event) => {
            event.stopPropagation();
            onChange(
              `${event.currentTarget.value}T${previousOffGridTime ? "" : time}`,
            );
          }}
        />
      </label>
      <label>
        <span className={grouped ? "sr-only" : undefined}>{label} time</span>
        <select
          aria-label={`${label} time`}
          value={
            previousOffGridTime || SESSION_START_TIMES.includes(time)
              ? time
              : ""
          }
          required
          onChange={(event) => {
            event.stopPropagation();
            onChange(`${date}T${event.currentTarget.value}`);
          }}
        >
          <option value="" disabled>
            Choose a time
          </option>
          {previousOffGridTime && (
            <option value={time}>{time} (existing)</option>
          )}
          {SESSION_START_TIMES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <input type="hidden" name={name} value={date && time ? value : ""} />
    </div>
  );
}
