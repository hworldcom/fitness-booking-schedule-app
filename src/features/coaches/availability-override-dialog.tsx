"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { CoachTrainingLocation } from "@/domain/coaches";
import {
  addCalendarDays,
  calendarDates,
  calendarPeriod,
} from "@/domain/coach-calendar";
import {
  expandAvailabilityRanges,
  isAvailabilityDate,
  type AvailabilityDate,
} from "@/domain/effective-availability";
import {
  AvailabilityDialog,
  AvailabilityRanges,
} from "./availability-editor-controls";
import {
  AVAILABILITY_DAYS,
  availabilityDatesInRange,
  availabilityMonth,
  rangesFromHours,
  type AvailabilityRange,
  type DateOverrideRange,
  type WeeklyRangeDraft,
} from "./availability-editor-model";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "long",
  timeZone: "UTC",
});
const dayFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "full",
  timeZone: "UTC",
});
const dateAtNoon = (date: string) => new Date(`${date}T12:00:00Z`);

export function overrideRangeLabel(from: string, through: string) {
  return from === through
    ? dateFormat.format(dateAtNoon(from))
    : dateFormat.formatRange(dateAtNoon(from), dateAtNoon(through));
}

export const overrideModes = [
  ["unavailable", "All day unavailable", "Take a day off across all venues."],
  ["custom", "Custom hours", "Use different hours or venues."],
  [
    "weekly",
    "Use normal week",
    "Restore eligible weekly hours on these dates.",
  ],
] as const;

type DateSelection = { from: string; through: string | null };

function OverrideCalendar({
  today,
  initialDate,
  selection,
  onSelect,
}: {
  today: string;
  initialDate: string;
  selection: DateSelection | null;
  onSelect: (date: string) => void;
}) {
  const [cursor, setCursor] = useState(
    initialDate < today ? today : initialDate,
  );
  const focusDay = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  const month = availabilityMonth(cursor);
  const { from, through } = calendarPeriod({ date: cursor, view: "month" });
  const days = calendarDates(from, through);

  useLayoutEffect(() => {
    if (moveFocus.current) {
      moveFocus.current = false;
      focusDay.current?.focus();
    }
  }, [cursor]);

  function navigateMonth(next: string) {
    if (isAvailabilityDate(next)) setCursor(next < today ? today : next);
  }

  function onCalendarKey(event: KeyboardEvent<HTMLButtonElement>) {
    const weekday = (dateAtNoon(cursor).getUTCDay() + 6) % 7;
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -weekday,
      End: 6 - weekday,
    };
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = addCalendarDays(cursor, step);
    if (!isAvailabilityDate(next) || next < today || next === cursor) return;
    moveFocus.current = true;
    setCursor(next);
  }

  return (
    <div className="availability-override-calendar">
      <div className="availability-override-month">
        <button
          type="button"
          className="availability-icon"
          aria-label="Previous calendar month"
          disabled={month.from <= today.slice(0, 7) + "-01"}
          onClick={() => navigateMonth(month.previous)}
        >
          <ChevronLeft size={18} />
        </button>
        <strong aria-live="polite">{month.label}</strong>
        <button
          type="button"
          className="availability-icon"
          aria-label="Next calendar month"
          onClick={() => navigateMonth(month.next)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <table aria-label={month.label}>
        <thead>
          <tr>
            {AVAILABILITY_DAYS.map((day) => (
              <th key={day} scope="col" aria-label={day}>
                {day.slice(0, 2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 6 }, (_, row) => (
            <tr key={days[row * 7]}>
              {days.slice(row * 7, (row + 1) * 7).map((date) => {
                if (date < month.from || date > month.through)
                  return <td key={date} />;
                const pressed =
                  !!selection &&
                  date >= selection.from &&
                  date <= (selection.through ?? selection.from);
                return (
                  <td key={date}>
                    <button
                      ref={date === cursor ? focusDay : null}
                      type="button"
                      aria-label={dayFormat.format(dateAtNoon(date))}
                      aria-pressed={pressed}
                      aria-current={date === today ? "date" : undefined}
                      disabled={date < today}
                      tabIndex={date === cursor ? 0 : -1}
                      onKeyDown={onCalendarKey}
                      onClick={() => {
                        setCursor(date);
                        onSelect(date);
                      }}
                    >
                      {Number(date.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AvailabilityOverrideDialog({
  today,
  initialDate,
  initialRange,
  editing,
  locations,
  week,
  onAdd,
  onClose,
}: {
  today: string;
  initialDate: string;
  initialRange?: DateOverrideRange;
  editing: boolean;
  locations: readonly CoachTrainingLocation[];
  week: WeeklyRangeDraft;
  onAdd: (range: DateOverrideRange) => string | undefined;
  onClose: () => void;
}) {
  const [selection, setSelection] = useState<DateSelection | null>(
    initialRange ?? null,
  );
  const [mode, setMode] = useState<AvailabilityDate["mode"]>(
    initialRange?.mode ?? "unavailable",
  );
  const [hours, setHours] = useState<readonly AvailabilityRange[] | null>(
    initialRange?.mode === "custom"
      ? rangesFromHours(initialRange.hours)
      : null,
  );
  const [error, setError] = useState("");
  function weeklyFor(date: string) {
    return week[(dateAtNoon(date).getUTCDay() + 6) % 7];
  }
  const customHours = hours ?? (selection ? weeklyFor(selection.from) : []);
  const end = selection?.through ?? selection?.from;
  const selectedDates =
    selection && end ? calendarDates(selection.from, end) : [];

  function select(date: string) {
    setSelection((current) => {
      if (!current || current.through) return { from: date, through: null };
      return date < current.from
        ? { from: date, through: current.from }
        : { from: current.from, through: date };
    });
    setError("");
  }

  function add() {
    if (!selection || !end) return;
    try {
      availabilityDatesInRange(selection.from, end);
      const expanded =
        mode === "custom" ? expandAvailabilityRanges(customHours) : [];
      if (mode === "custom" && !expanded.length)
        throw new Error("Add at least one time block for custom hours.");
      const error = onAdd({
        from: selection.from,
        through: end,
        mode,
        hours: expanded,
      });
      if (error) setError(error);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Check the override dates and hours.",
      );
    }
  }

  return (
    <AvailabilityDialog
      title={
        editing ? "Edit availability override" : "Add availability override"
      }
      onClose={onClose}
    >
      <p>Choose one day, or select a start and end date.</p>
      <OverrideCalendar
        today={today}
        initialDate={initialRange?.from ?? initialDate}
        selection={selection}
        onSelect={select}
      />
      <p className="availability-override-selection" aria-live="polite">
        {selection && end
          ? overrideRangeLabel(selection.from, end)
          : "Select a date or range"}
      </p>
      <fieldset className="availability-modes" disabled={!selection}>
        <legend>Availability for these dates</legend>
        {overrideModes.map(([value, label, help]) => (
          <label key={value}>
            <input
              type="radio"
              name="availability-override-mode"
              checked={mode === value}
              onChange={() => {
                setMode(value);
                setError("");
              }}
            />
            <span>
              <strong>{label}</strong>
              <small>{help}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {mode === "custom" && selection && (
        <AvailabilityRanges
          label="Date override"
          ranges={customHours}
          locations={locations}
          disabled={false}
          onChange={(ranges) => {
            setHours(ranges);
            setError("");
          }}
        />
      )}
      {mode === "weekly" && selection && (
        <div className="availability-normal-preview">
          <strong>Current weekly hours</strong>
          {selectedDates.map((date) => (
            <p key={date}>
              {dateFormat.format(dateAtNoon(date))}:{" "}
              {weeklyFor(date)
                .map(
                  (range) =>
                    `${range.startTime}–${range.endTime} · ${locations.find((location) => location.id === range.locationId)?.publicName ?? "Unavailable venue"}`,
                )
                .join(", ") || "Day off"}
            </p>
          ))}
        </div>
      )}
      {error && (
        <p className="availability-notice error" role="alert">
          {error}
        </p>
      )}
      <div className="availability-dialog-actions">
        <button type="button" className="button secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="button dark"
          disabled={!selection}
          onClick={add}
        >
          {editing ? "Update" : "Add"}
        </button>
      </div>
    </AvailabilityDialog>
  );
}
