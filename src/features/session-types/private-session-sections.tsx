"use client";

import {
  CalendarDays,
  CalendarRange,
  ChevronRight,
  Tag,
  UserRound,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Modal } from "@/components/ui";
import {
  DEFAULT_PRIVATE_SESSION_SETTINGS,
  privateSessionPriceLabel,
  type PrivateSessionSettings,
} from "@/domain/private-session-settings";
import {
  isQuarterHourSessionDuration,
  SESSION_DURATIONS,
  type SessionType,
} from "@/domain/session-types";
import { berlinLocalInput, berlinLocalInstant } from "@/domain/berlin-time";
import { euroCents } from "@/events/owner-form";
import { ActivityDateTimeField } from "./session-start-field";
import { AppointmentAvailability } from "./appointment-availability";
import {
  RetainedSessions,
  type SavedAvailability,
} from "@/features/coaches/availability-editor";
import "./private-session-sections.css";

const sections = [
  { id: "pricing", title: "Rates", icon: Tag },
  { id: "availability", title: "Availability", icon: CalendarRange },
  { id: "timing", title: "Date and time", icon: CalendarDays },
  { id: "capacity", title: "Capacity", icon: UserRound },
] as const;
type Section = (typeof sections)[number]["id"];
const setupMessage =
  "These settings require the latest local database migration.";

export function privateSessionTimingLabel(draft: SessionType) {
  const start = draft.privateSettings?.startsAt;
  if (!start) return `${draft.durationMinutes} min · Recurring`;
  const date = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Berlin",
  }).format(new Date(start));
  return `${date} · ${draft.durationMinutes} min`;
}

function privateSessionCapacityLabel(capacity: number | null) {
  if (capacity === null) return "No total limit";
  return capacity === 1 ? "1 booking total" : `${capacity} bookings total`;
}

export type AppointmentProvider = {
  providerName: string;
  availabilityScope: string;
};

type Props = {
  draft: SessionType;
  provider: AppointmentProvider;
  locations: readonly { id: string; name: string }[];
  settingsEnabled: boolean;
  locked: boolean;
  creating?: boolean;
  onChange: (draft: SessionType) => void;
};

export function PrivateSessionSections({
  draft,
  provider,
  locations,
  settingsEnabled,
  locked,
  creating = false,
  onChange,
}: Props) {
  const [active, setActive] = useState<Section | null>(null);
  const [savedAvailability, setSavedAvailability] =
    useState<SavedAvailability | null>(null);
  const settings = draft.privateSettings ?? DEFAULT_PRIVATE_SESSION_SETTINGS;
  const summary = {
    timing: privateSessionTimingLabel(draft),
    pricing: privateSessionPriceLabel(settings),
    availability: "Schedule and date overrides",
    capacity: privateSessionCapacityLabel(settings.totalCapacity),
  };
  const close = () => setActive(null);
  const visibleSections = sections.filter(
    ({ id }) => !creating || id === "pricing" || id === "availability",
  );
  const panel = visibleSections.find(({ id }) => id === active);

  return (
    <section
      className="private-session-sections"
      aria-label="Appointment settings"
    >
      <div className="private-session-section">
        <span className="private-session-section-icon">
          <UserRound size={17} aria-hidden="true" />
        </span>
        <span>
          <strong>Service provider</strong>
          <small>{provider.providerName}</small>
        </span>
      </div>
      {visibleSections.map(({ id, title, icon: Icon }) => (
        <button
          key={id}
          type="button"
          className="private-session-section"
          aria-haspopup="dialog"
          disabled={locked}
          onClick={() => setActive(id)}
        >
          <span className="private-session-section-icon">
            <Icon size={17} aria-hidden="true" />
          </span>
          <span>
            <strong>{title}</strong>
            <small>{summary[id]}</small>
          </span>
          <ChevronRight size={17} aria-hidden="true" />
        </button>
      ))}
      {savedAvailability && (
        <div>
          <p role="status" className="availability-notice success">
            Availability saved.
          </p>
          {(savedAvailability.closedRequestCount > 0 ||
            savedAvailability.retainedSessions.length > 0) && (
            <RetainedSessions result={savedAvailability} preview={false} />
          )}
        </div>
      )}
      {panel &&
        !locked &&
        createPortal(
          panel.id === "availability" ? (
            <AppointmentAvailability
              scope={provider.availabilityScope}
              onClose={close}
              onSaved={(result) => {
                setSavedAvailability(result);
                close();
              }}
            />
          ) : (
            <Modal
              key={panel.id}
              title={panel.title}
              eyebrow="Appointment"
              className="private-session-drawer"
              onClose={close}
            >
              {panel.id === "timing" ? (
                <TimingFields
                  draft={draft}
                  locations={locations}
                  settingsEnabled={settingsEnabled}
                  onCancel={close}
                  onSave={(next) => {
                    onChange(next);
                    close();
                  }}
                />
              ) : !settingsEnabled ? (
                <>
                  <p>{setupMessage}</p>
                  <div className="private-session-drawer-actions">
                    <button
                      type="button"
                      className="button secondary"
                      onClick={close}
                    >
                      Done
                    </button>
                  </div>
                </>
              ) : panel.id === "pricing" ? (
                <PricingFields
                  settings={settings}
                  onCancel={close}
                  onSave={(next) => {
                    onChange({ ...draft, privateSettings: next });
                    close();
                  }}
                />
              ) : (
                <CapacityFields
                  settings={settings}
                  onCancel={close}
                  onSave={(next) => {
                    onChange({ ...draft, privateSettings: next });
                    close();
                  }}
                />
              )}
            </Modal>
          ),
          document.body,
        )}
    </section>
  );
}

function SectionActions({ onCancel }: { onCancel: () => void }) {
  return (
    <div className="private-session-drawer-actions">
      <button type="button" className="button secondary" onClick={onCancel}>
        Cancel
      </button>
      <button type="submit" className="button dark">
        Save
      </button>
    </div>
  );
}

function suggestedEnd(start: string, duration: SessionType["durationMinutes"]) {
  return berlinLocalInput(
    new Date(Date.parse(start) + duration * 60_000).toISOString(),
  );
}

function TimingFields({
  draft,
  locations,
  settingsEnabled,
  onCancel,
  onSave,
}: Pick<Props, "draft" | "locations" | "settingsEnabled"> & {
  onCancel: () => void;
  onSave: (draft: SessionType) => void;
}) {
  const current = draft.privateSettings?.startsAt;
  const start = current ? berlinLocalInput(current) : "";
  const [specific, setSpecific] = useState(Boolean(current));
  const [startsAt, setStartsAt] = useState(start);
  const [endsAt, setEndsAt] = useState(
    current ? suggestedEnd(current, draft.durationMinutes) : "",
  );
  const [venue, setVenue] = useState(draft.defaultLocationId ?? "");
  const duration =
    SESSION_DURATIONS.find((minutes) => minutes === draft.durationMinutes) ??
    60;
  const [color, setColor] = useState(draft.color);
  const [bookable, setBookable] = useState(draft.bookable);
  const [error, setError] = useState("");
  const today = berlinLocalInput(new Date().toISOString()).slice(0, 10);
  const earliest =
    start && start.slice(0, 10) < today ? start.slice(0, 10) : today;

  function changeStart(value: string) {
    setError("");
    setStartsAt(value);
    const instant = berlinLocalInstant(value);
    const proposedEnd = instant ? suggestedEnd(instant, duration) : "";
    const [date] = value.split("T");
    const time =
      proposedEnd.startsWith(`${date}T`) && berlinLocalInstant(proposedEnd)
        ? proposedEnd.slice(11)
        : "";
    setEndsAt(date ? `${date}T${time}` : "");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const instant = specific ? berlinLocalInstant(startsAt) : null;
    let sessionDuration: SessionType["durationMinutes"] = duration;
    if (specific) {
      if (
        !instant ||
        Date.parse(instant) % 900_000 !== 0 ||
        (instant !== current && Date.parse(instant) <= Date.now())
      ) {
        setError(
          "Choose a future, unambiguous Berlin time on a 15-minute interval.",
        );
        return;
      }
      if (!venue || !locations.some(({ id }) => venue === id)) {
        setError("Choose an active venue for this time slot.");
        return;
      }
      const end = berlinLocalInstant(endsAt);
      if (!end || endsAt.slice(0, 10) !== startsAt.slice(0, 10)) {
        setError(
          "Choose a session that ends on the same day at a valid Berlin time.",
        );
        return;
      }
      const selectedDuration = (Date.parse(end) - Date.parse(instant)) / 60_000;
      if (!isQuarterHourSessionDuration(selectedDuration)) {
        setError("Choose an end after the start on a 15-minute interval.");
        return;
      }
      sessionDuration = selectedDuration;
    }
    onSave({
      ...draft,
      durationMinutes: sessionDuration,
      color,
      bookable,
      defaultLocationId: specific ? venue : draft.defaultLocationId,
      ...(draft.privateSettings || instant
        ? {
            privateSettings: {
              ...DEFAULT_PRIVATE_SESSION_SETTINGS,
              ...draft.privateSettings,
              startsAt: instant,
            },
          }
        : {}),
    });
  }

  return (
    <form
      className="private-session-drawer-form"
      onSubmit={submit}
      onChange={() => setError("")}
    >
      <fieldset className="private-session-drawer-options">
        <legend>How should clients book?</legend>
        <label className="private-session-choice">
          <input
            type="radio"
            name="private-timing"
            checked={!specific}
            onChange={() => setSpecific(false)}
          />
          <span>
            <strong>Recurring</strong>
            <small>
              Clients request a time during your weekly working hours.
            </small>
          </span>
        </label>
        <label className="private-session-choice">
          <input
            type="radio"
            name="private-timing"
            checked={specific}
            disabled={!settingsEnabled}
            onChange={() => setSpecific(true)}
          />
          <span>
            <strong>Specific date</strong>
            <small>Offer a single time slot at a chosen venue.</small>
          </span>
        </label>
      </fieldset>
      {specific && (
        <>
          <small>Europe/Berlin</small>
          <ActivityDateTimeField
            name="startsAt"
            label="Starts at"
            value={startsAt}
            minDate={earliest}
            interactive
            grouped
            onChange={changeStart}
          />
          <ActivityDateTimeField
            name="endsAt"
            label="Ends at"
            value={endsAt}
            minDate={startsAt.split("T")[0] || earliest}
            interactive
            grouped
            onChange={(value) => {
              setError("");
              setEndsAt(value);
            }}
          />
          <small>Choose an end on the same day.</small>
          <label>
            Venue for this time slot
            <select
              aria-label="Venue for this time slot"
              value={venue}
              required
              onChange={(event) => setVenue(event.target.value)}
            >
              <option value="">Choose a venue</option>
              {locations.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {!settingsEnabled && <small>{setupMessage}</small>}
      <label>
        Calendar color
        <input
          type="color"
          value={color}
          onChange={(event) => setColor(event.target.value)}
        />
      </label>
      <label className="private-session-choice">
        <input
          type="checkbox"
          checked={bookable}
          onChange={(event) => setBookable(event.target.checked)}
        />
        Allow clients to request this session
      </label>
      {error && <p role="alert">{error}</p>}
      <SectionActions onCancel={onCancel} />
    </form>
  );
}

function PricingFields({
  settings,
  onCancel,
  onSave,
}: {
  settings: PrivateSessionSettings;
  onCancel: () => void;
  onSave: (settings: PrivateSessionSettings) => void;
}) {
  const [mode, setMode] = useState(settings.priceMode);
  const [amount, setAmount] = useState(
    settings.priceMode === "paid" && settings.amountCents !== null
      ? (settings.amountCents / 100).toFixed(2)
      : "",
  );
  const [minimum, setMinimum] = useState(
    settings.priceMode === "donation" && settings.amountCents !== null
      ? (settings.amountCents / 100).toFixed(2)
      : "0",
  );
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const amountCents =
      mode === "paid"
        ? euroCents(amount)
        : mode === "donation"
          ? euroCents(minimum)
          : null;
    if (
      (mode === "paid" && !amountCents) ||
      (mode === "donation" && amountCents === null)
    ) {
      setError("Enter a valid euro amount.");
      return;
    }
    onSave({ ...settings, priceMode: mode, amountCents });
  }
  return (
    <form
      className="private-session-drawer-form"
      onSubmit={submit}
      onChange={() => setError("")}
    >
      <fieldset className="private-session-drawer-options">
        <legend>Rate for one appointment</legend>
        {(
          [
            ["free", "Free", "No appointment fee."],
            ["paid", "Paid", "Set a price per appointment."],
            ["donation", "Donation", "Let clients choose what to contribute."],
            [
              "request",
              "Price on request",
              "Agree on a price with the client.",
            ],
          ] as const
        ).map(([id, title, description]) => (
          <label key={id} className="private-session-choice">
            <input
              type="radio"
              name="private-price"
              value={id}
              checked={mode === id}
              onChange={() => setMode(id)}
            />
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {mode === "paid" && (
        <label>
          Price per appointment (€)
          <input
            type="number"
            min="0.01"
            max="21474836.47"
            step="0.01"
            required
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
      )}
      {mode === "donation" && (
        <label>
          Minimum donation (€)
          <input
            type="number"
            min="0"
            max="21474836.47"
            step="0.01"
            required
            value={minimum}
            onChange={(event) => setMinimum(event.target.value)}
          />
          <small>Set €0 for an optional donation.</small>
        </label>
      )}
      <small>Clients pay the coach directly.</small>
      {error && <p role="alert">{error}</p>}
      <SectionActions onCancel={onCancel} />
    </form>
  );
}

function CapacityFields({
  settings,
  onCancel,
  onSave,
}: {
  settings: PrivateSessionSettings;
  onCancel: () => void;
  onSave: (settings: PrivateSessionSettings) => void;
}) {
  const [limited, setLimited] = useState(settings.totalCapacity !== null);
  const [limit, setLimit] = useState(settings.totalCapacity?.toString() ?? "");
  return (
    <form
      className="private-session-drawer-form"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const totalCapacity = limited ? Number(limit) : null;
        if (
          totalCapacity !== null &&
          (!Number.isInteger(totalCapacity) ||
            totalCapacity < 1 ||
            totalCapacity > 2147483647)
        )
          return;
        onSave({ ...settings, totalCapacity });
      }}
    >
      <fieldset className="private-session-drawer-options">
        <legend>Total capacity</legend>
        <p>Across all offered time slots, with one client per slot.</p>
        <label className="private-session-choice">
          <input
            type="radio"
            name="private-capacity"
            checked={!limited}
            onChange={() => setLimited(false)}
          />
          <span>
            <strong>No limit</strong>
            <small>Keep taking bookings as slots open.</small>
          </span>
        </label>
        <label className="private-session-choice">
          <input
            type="radio"
            name="private-capacity"
            checked={limited}
            onChange={() => setLimited(true)}
          />
          <span>
            <strong>Set a limit</strong>
            <small>Cap the total number of bookings.</small>
          </span>
        </label>
      </fieldset>
      {limited && (
        <label>
          Maximum bookings
          <input
            type="number"
            min="1"
            max="2147483647"
            step="1"
            required
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
          />
        </label>
      )}
      <SectionActions onCancel={onCancel} />
    </form>
  );
}
