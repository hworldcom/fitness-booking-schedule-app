"use client";

import { CalendarDays } from "lucide-react";
import { useId, useState } from "react";
import {
  GROUP_DEADLINE_HOURS,
  groupOccurrenceDates,
} from "@/domain/group-recurrence";
import {
  ActivityDateTimeField,
  SESSION_START_TIMES,
} from "@/features/session-types/session-start-field";
import { berlinLocalInput, berlinLocalInstant } from "@/domain/berlin-time";
import { classScheduleRecurrence, type DraftValues } from "@/events/owner-form";
import { EventSettingsSection } from "./event-settings-section";

const timingFields = [
  { name: "startsAt", label: "Starts at" },
  { name: "endsAt", label: "Ends at" },
] as const;
type Timing = Pick<
  DraftValues,
  | "startsAt"
  | "endsAt"
  | "decisionDeadlineAt"
  | "recurrenceMode"
  | "recurrenceUntil"
  | "recurrenceWeekdays"
  | "recurrenceLead"
>;
type Range = Pick<Timing, "startsAt" | "endsAt">;
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function TimingFields({
  timing,
  saved,
  kind,
  interactive = false,
}: {
  timing: Timing;
  saved: Range;
  kind: "class" | "event";
  interactive?: boolean;
}) {
  const deadlineHelpId = useId();
  const [range, setRange] = useState<Range>(timing);
  const [recurrenceMode, setRecurrenceMode] = useState(
    timing.recurrenceMode === "weekly" ? "weekly" : "single",
  );
  const [selectedDays, setSelectedDays] = useState(
    timing.recurrenceWeekdays?.split(",").map(Number) ?? [],
  );
  return (
    <>
      <p className="coach-event-hint">All times use Europe/Berlin.</p>
      {kind === "class" &&
        (interactive ? (
          <label>
            Schedule
            <select
              name="recurrenceMode"
              value={recurrenceMode}
              onChange={(event) => setRecurrenceMode(event.target.value)}
            >
              <option value="single">Single date</option>
              <option value="weekly">Recurring</option>
            </select>
          </label>
        ) : (
          <input type="hidden" name="recurrenceMode" value={recurrenceMode} />
        ))}
      {timingFields.map(({ name, label }) => (
        <ActivityDateTimeField
          key={name}
          name={name}
          label={label}
          value={interactive ? range[name] : timing[name]}
          savedValue={saved[name]}
          interactive={interactive}
          grouped
          onChange={(value) =>
            setRange((current) => ({ ...current, [name]: value }))
          }
        />
      ))}
      {kind === "class" ? (
        <>
          {recurrenceMode === "weekly" && (
            <>
              <fieldset className="session-creation-weekdays">
                <legend>Repeat weekly on</legend>
                {interactive ? (
                  <>
                    <input
                      type="hidden"
                      name="recurrenceWeekdays"
                      value={selectedDays.join(",")}
                    />
                    {weekdays.map((day, index) => (
                      <label key={day}>
                        <input
                          type="checkbox"
                          checked={selectedDays.includes(index + 1)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setSelectedDays((current) =>
                              checked
                                ? [...current, index + 1].sort((a, b) => a - b)
                                : current.filter(
                                    (value) => value !== index + 1,
                                  ),
                            );
                          }}
                        />
                        {day}
                      </label>
                    ))}
                  </>
                ) : (
                  <label>
                    Weekdays (1 for Monday through 7 for Sunday, separated by
                    commas)
                    <input
                      name="recurrenceWeekdays"
                      defaultValue={timing.recurrenceWeekdays}
                      required
                    />
                  </label>
                )}
              </fieldset>
              <label>
                Repeat until
                <input
                  name="recurrenceUntil"
                  type="date"
                  defaultValue={timing.recurrenceUntil}
                  required
                />
              </label>
            </>
          )}
          <input
            type="hidden"
            name="decisionDeadlineAt"
            value={timing.decisionDeadlineAt}
          />
          <label>
            Registration closes
            <select
              name="recurrenceLead"
              defaultValue={timing.recurrenceLead ?? "6"}
            >
              {GROUP_DEADLINE_HOURS.map((hours) => (
                <option key={hours} value={hours}>
                  {hours} {hours === 1 ? "hour" : "hours"} before class
                </option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <label>
          Coach decision deadline
          <input
            type="datetime-local"
            name="decisionDeadlineAt"
            aria-label="Coach decision deadline"
            aria-describedby={deadlineHelpId}
            defaultValue={timing.decisionDeadlineAt}
            required
          />
          <small id={deadlineHelpId}>
            Without your confirmation before this time, the event becomes Not
            confirmed.
          </small>
        </label>
      )}
    </>
  );
}

export function EventTimingSection({
  kind,
  timing,
  summary,
  saved,
  interactive,
  onSave,
}: {
  kind: "class" | "event";
  timing: Timing;
  summary: string;
  saved: Range;
  interactive: boolean;
  onSave: (timing: Timing) => void;
}) {
  const values: Timing = {
    startsAt: timing.startsAt,
    endsAt: timing.endsAt,
    decisionDeadlineAt: timing.decisionDeadlineAt,
  };
  if (kind === "class") {
    values.recurrenceMode = timing.recurrenceMode ?? "single";
    values.recurrenceLead = timing.recurrenceLead ?? "6";
    if (values.recurrenceMode === "weekly") {
      values.recurrenceWeekdays = timing.recurrenceWeekdays ?? "";
      values.recurrenceUntil = timing.recurrenceUntil ?? "";
    }
  }

  function save(form: FormData) {
    const next: Timing = {
      startsAt: String(form.get("startsAt")),
      endsAt: String(form.get("endsAt")),
      decisionDeadlineAt: String(form.get("decisionDeadlineAt")),
    };
    const start = berlinLocalInstant(next.startsAt);
    const end = berlinLocalInstant(next.endsAt);
    if (!start || !end)
      return "Choose Berlin times that don’t fall in a skipped or repeated hour.";
    if (
      timingFields.some(
        ({ name }) =>
          next[name] !== saved[name] &&
          !SESSION_START_TIMES.includes(next[name].slice(11)),
      )
    )
      return "Choose a start and end on 15-minute intervals.";
    if (end <= start) return "The end must be after the start.";

    if (kind === "class") {
      next.recurrenceMode = String(form.get("recurrenceMode"));
      next.recurrenceLead = String(form.get("recurrenceLead"));
      if (next.recurrenceMode === "weekly") {
        next.recurrenceWeekdays = String(form.get("recurrenceWeekdays"));
        next.recurrenceUntil = String(form.get("recurrenceUntil"));
      }
      const date = next.startsAt.slice(0, 10);
      if (next.endsAt.slice(0, 10) !== date)
        return "Choose a start and end on the same day.";
      const rule = classScheduleRecurrence(next);
      const first = rule && groupOccurrenceDates(date, rule)[0];
      if (!rule || !first)
        return "Choose a class date and keep repeating dates within 12 weeks.";
      const firstStart = berlinLocalInstant(first + next.startsAt.slice(10));
      if (!firstStart)
        return "Choose a start time that is unambiguous on the first class date.";
      next.decisionDeadlineAt = berlinLocalInput(
        new Date(
          Date.parse(firstStart) - rule.deadlineHours * 3_600_000,
        ).toISOString(),
      );
    } else {
      const deadline = berlinLocalInstant(next.decisionDeadlineAt);
      if (!deadline)
        return "Choose a Berlin deadline that doesn’t fall in a skipped or repeated hour.";
      if (deadline >= start)
        return "The decision deadline must be before the start.";
    }
    onSave(next);
  }

  return (
    <EventSettingsSection
      title="Date and time"
      eyebrow={kind === "class" ? "Class" : "Event"}
      summary={summary}
      icon={CalendarDays}
      interactive={interactive}
      values={values}
      inlineFields={<TimingFields timing={values} saved={saved} kind={kind} />}
      onSave={save}
    >
      <TimingFields timing={values} saved={saved} kind={kind} interactive />
    </EventSettingsSection>
  );
}
