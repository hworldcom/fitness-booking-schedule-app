"use client";

import { CalendarRange } from "lucide-react";
import { useId, useState } from "react";
import { createPortal } from "react-dom";
import type { GymSaveState } from "@/app/gym-workspace/actions";
import { Modal } from "@/components/ui";
import { berlinAvailabilityDate } from "@/domain/effective-availability";
import {
  GYM_APPOINTMENT_DURATIONS,
  gymMoney,
  type GymAppointmentSchedule,
  type GymAppointmentWindow,
  type GymTeamMember,
  type ManagedGymAppointment,
} from "@/domain/gym-workspace";
import { AVAILABILITY_DAYS } from "@/features/coaches/availability-editor-model";
import { DEFAULT_APPOINTMENT_COVER } from "@/features/session-types/activity-cover";
import { SessionCreationPreview } from "@/features/session-types/session-creation-layout";
import "@/features/session-types/private-session-sections.css";
import { ActivityCoverControl, ActivityGalleryControls } from "@/features/event-photos/activity-rail";
import { GymSaveForm, useGymAppointmentPhotos } from "./gym-workspace-forms";

const quarterHours = Array.from({ length: 97 }, (_, i) => i * 15);
const emptySchedule: GymAppointmentSchedule = {
  weeklyWindows: [],
  dateOverrides: [],
};
const normalWindow: GymAppointmentWindow = {
  startMinute: 540,
  endMinute: 1020,
};

function timeLabel(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function TimeWindows({
  label,
  windows,
  onChange,
}: {
  label: string;
  windows: readonly GymAppointmentWindow[];
  onChange: (windows: readonly GymAppointmentWindow[]) => void;
}) {
  return (
    <fieldset className="gym-appointment-windows">
      <legend>{label}</legend>
      {windows.length === 0 && <small>Unavailable</small>}
      {windows.map((window, index) => (
        <div className="gym-appointment-window" key={index}>
          {(["startMinute", "endMinute"] as const).map((field) => (
            <label key={field}>
              {field === "startMinute" ? "From" : "To"}
              <select
                aria-label={`${label} window ${index + 1} ${field === "startMinute" ? "start" : "end"}`}
                value={window[field]}
                onChange={(event) => {
                  const minutes = Number(event.target.value);
                  onChange(
                    windows.map((row, i) =>
                      i === index ? { ...row, [field]: minutes } : row,
                    ),
                  );
                }}
              >
                {(field === "startMinute"
                  ? quarterHours.slice(0, -1)
                  : quarterHours.slice(1)
                ).map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {timeLabel(minutes)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button
            type="button"
            className="button secondary"
            onClick={() => onChange(windows.filter((_, i) => i !== index))}
          >
            Remove
            <span className="sr-only">
              {" "}
              {label} window {index + 1}
            </span>
          </button>
        </div>
      ))}
      <button
        type="button"
        className="button secondary"
        disabled={windows.length >= 8}
        onClick={() => onChange([...windows, normalWindow])}
      >
        Add time block<span className="sr-only"> for {label}</span>
      </button>
    </fieldset>
  );
}

function overlaps(windows: readonly GymAppointmentWindow[]) {
  const sorted = [...windows].sort((a, b) => a.startMinute - b.startMinute);
  return sorted.some(
    (window, index) =>
      window.startMinute >= window.endMinute ||
      (index > 0 && sorted[index - 1].endMinute > window.startMinute),
  );
}

function GymAppointmentAvailability({
  initial,
  onCancel,
  onSave,
}: {
  initial: GymAppointmentSchedule;
  onCancel: () => void;
  onSave: (next: GymAppointmentSchedule) => void;
}) {
  const [schedule, setSchedule] = useState(initial);
  const [tab, setTab] = useState<"weekly" | "dates">("weekly");
  const [today] = useState(() => berlinAvailabilityDate(new Date()));
  const [date, setDate] = useState(today);
  const [error, setError] = useState("");
  const days = AVAILABILITY_DAYS.map((day, index) => ({
    day,
    weekday: index + 1,
    windows: schedule.weeklyWindows.filter(
      (window) => window.weekday === index + 1,
    ),
  }));
  const selected = schedule.dateOverrides.find((entry) => entry.date === date);

  function apply() {
    if (
      days.some(({ windows }) => overlaps(windows)) ||
      schedule.dateOverrides.some(({ windows }) => overlaps(windows))
    ) {
      setError(
        "Time blocks must end after their start and cannot overlap on the same day.",
      );
      return;
    }
    onSave(schedule);
  }

  return createPortal(
    <Modal
      title="Availability"
      eyebrow="Appointment"
      className="private-session-drawer"
      onClose={onCancel}
    >
      <p>
        Set the gym’s normal hours and date overrides for this appointment.
        Times are in Berlin.
      </p>
      <div
        className="workspace-section-navigation"
        aria-label="Availability sections"
      >
        <button
          type="button"
          aria-pressed={tab === "weekly"}
          onClick={() => setTab("weekly")}
        >
          Schedule
        </button>
        <button
          type="button"
          aria-pressed={tab === "dates"}
          onClick={() => setTab("dates")}
        >
          Date overrides
        </button>
      </div>
      <div className="private-session-drawer-form">
        {tab === "weekly" ? (
          days.map(({ day, weekday, windows }) => (
            <TimeWindows
              key={day}
              label={day}
              windows={windows}
              onChange={(next) => {
                setError("");
                setSchedule({
                  ...schedule,
                  weeklyWindows: [
                    ...schedule.weeklyWindows.filter(
                      (window) => window.weekday !== weekday,
                    ),
                    ...next.map((window) => ({ ...window, weekday })),
                  ],
                });
              }}
            />
          ))
        ) : (
          <>
            <label>
              Date to override
              <input
                type="date"
                value={date}
                min={today}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            {schedule.dateOverrides.length > 0 && (
              <label>
                Existing overrides
                <select
                  value={selected ? date : ""}
                  onChange={(event) => setDate(event.target.value)}
                >
                  <option value="" disabled>
                    Choose an override
                  </option>
                  {schedule.dateOverrides.map((entry) => (
                    <option key={entry.date} value={entry.date}>
                      {entry.date}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selected ? (
              <>
                <TimeWindows
                  label="Override"
                  windows={selected.windows}
                  onChange={(windows) => {
                    setError("");
                    setSchedule({
                      ...schedule,
                      dateOverrides: schedule.dateOverrides.map((entry) =>
                        entry.date === date ? { date, windows } : entry,
                      ),
                    });
                  }}
                />
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    setError("");
                    setSchedule({
                      ...schedule,
                      dateOverrides: schedule.dateOverrides.filter(
                        (entry) => entry.date !== date,
                      ),
                    });
                  }}
                >
                  Restore weekly schedule
                </button>
              </>
            ) : (
              <button
                type="button"
                className="button secondary"
                disabled={
                  !date || date < today || schedule.dateOverrides.length >= 366
                }
                onClick={() =>
                  setSchedule({
                    ...schedule,
                    dateOverrides: [
                      ...schedule.dateOverrides,
                      { date, windows: [] },
                    ],
                  })
                }
              >
                Add date override
              </button>
            )}
            <small>
              A date override with no time blocks makes the gym unavailable for
              this appointment all day.
            </small>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="private-session-drawer-actions">
          <button type="button" className="button secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="button dark" onClick={apply}>
            Apply availability
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  );
}

export function GymManagedAppointmentEditor({
  save: initialSave,
  gymId,
  id: initialId,
  appointment,
  team,
  providerName,
  venue,
}: {
  save: (previous: GymSaveState, form: FormData) => Promise<GymSaveState>;
  gymId: string;
  id: string;
  appointment?: ManagedGymAppointment;
  team: readonly GymTeamMember[];
  providerName: string;
  venue: string;
}) {
  const { id, save, rail, locked, feedback, onSubmit } = useGymAppointmentPhotos({
    gymId, initialId, saved: !!appointment, initialSave,
  });
  const [name, setName] = useState(appointment?.name ?? "");
  const [description, setDescription] = useState(
    appointment?.description ?? "",
  );
  const [duration, setDuration] = useState(appointment?.durationMinutes ?? 60);
  const [rate, setRate] = useState(
    appointment ? (appointment.amountCents / 100).toFixed(2) : "0",
  );
  const [schedule, setSchedule] = useState<GymAppointmentSchedule>(
    appointment
      ? {
          weeklyWindows: appointment.weeklyWindows,
          dateOverrides: appointment.dateOverrides,
        }
      : emptySchedule,
  );
  const [availabilityOpen, setAvailabilityOpen] = useState(false);
  const rateHint = useId();
  const coaches = team.filter((member) => member.status === "linked");
  const rateNumber = Number(rate);

  return (
    <div className="gym-editor-grid">
      <section className="gym-workspace-card">
        <GymSaveForm
          save={save}
          operation="managed-appointment-draft"
          id={id}
          revision={appointment?.revision ?? 0}
          locked={locked}
          onSubmit={onSubmit}
          feedback={feedback}
        >
          <label className="gym-field">
            Name
            <input
              name="name"
              minLength={2}
              maxLength={80}
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="gym-field">
            Description
            <textarea
              name="description"
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <div className="gym-appointment-basics">
            <label className="gym-field">
              Duration
              <select
                name="durationMinutes"
                value={duration}
                onChange={(event) => setDuration(Number(event.target.value))}
              >
                {GYM_APPOINTMENT_DURATIONS.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} minutes
                  </option>
                ))}
              </select>
            </label>
            <label className="gym-field">
              Type
              <input value="Personal Training" readOnly />
            </label>
          </div>
          <div>
            <strong>Service provider</strong>
            <p>{providerName}</p>
          </div>
          <label className="gym-field">
            Assigned coach
            <select
              name="memberId"
              defaultValue={
                appointment?.assignmentActive ? appointment.memberId : ""
              }
              required
            >
              <option value="" disabled>
                Choose a linked coach
              </option>
              {coaches.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
            {!coaches.length && (
              <small>
                Link a coach in Team before saving this appointment.
              </small>
            )}
          </label>
          <label className="gym-field">
            Rate per appointment (€)
            <input
              name="rate"
              type="number"
              min="0"
              max="10000"
              step="0.01"
              value={rate}
              onChange={(event) => setRate(event.target.value)}
              aria-describedby={rateHint}
              required
            />
          </label>
          <small id={rateHint}>Enter €0 for a free appointment.</small>
          <input
            type="hidden"
            name="availability"
            value={JSON.stringify(schedule)}
          />
          <button
            className="gym-action"
            type="button"
            aria-haspopup="dialog"
            onClick={() => setAvailabilityOpen(true)}
          >
            <CalendarRange size={17} aria-hidden="true" /> Availability
          </button>
          <button
            className="gym-action primary"
            type="submit"
            disabled={!coaches.length}
          >
            Save draft
          </button>
        </GymSaveForm>
      </section>
      <SessionCreationPreview
        kind="Appointment"
        fallbackCover={DEFAULT_APPOINTMENT_COVER}
        cover={rail.cover ?? undefined}
        coverAction={<ActivityCoverControl rail={rail} disabled={locked} />}
        photoControls={<ActivityGalleryControls rail={rail} disabled={locked} />}
        title={name}
        description={description}
        venue={venue}
        timing={`${duration} min`}
        price={
          rate === "" || !Number.isFinite(rateNumber)
            ? undefined
            : rateNumber === 0
              ? "Free"
              : gymMoney(Math.round(rateNumber * 100))
        }
      />
      {availabilityOpen && (
        <GymAppointmentAvailability
          initial={schedule}
          onCancel={() => setAvailabilityOpen(false)}
          onSave={(next) => {
            setSchedule(next);
            setAvailabilityOpen(false);
          }}
        />
      )}
    </div>
  );
}
