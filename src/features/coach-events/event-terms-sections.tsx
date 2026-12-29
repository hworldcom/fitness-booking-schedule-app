"use client";

import { Tag, UsersRound } from "lucide-react";
import { useState } from "react";
import type { GroupPriceMode } from "@/domain/group-sessions";
import { euroCents, type DraftValues } from "@/events/owner-form";
import { EventSettingsSection } from "./event-settings-section";

const paidOptions = [
  ["free", "Free", "No participation fee."],
  ["paid", "Paid", "Set a price per person."],
] as const;
const donationOption = [
  "donation",
  "Donation",
  "Let participants choose what to contribute.",
] as const;
const pricePattern = "(?:0|[1-9][0-9]{0,7})(?:\\.[0-9]{1,2})?";

function PriceChoices({
  price,
  initialMode,
  extended,
}: {
  price: string;
  initialMode: GroupPriceMode;
  extended: boolean;
}) {
  const [mode, setMode] = useState(initialMode);
  const [amount, setAmount] = useState(initialMode === "paid" ? price : "");
  const [minimum, setMinimum] = useState(
    initialMode === "donation" ? price : "0",
  );
  const options = extended ? [...paidOptions, donationOption] : paidOptions;
  return (
    <>
      <fieldset className="private-session-drawer-options">
        <legend>How much does this event cost?</legend>
        {options.map(([id, title, description]) => (
          <label key={id} className="private-session-choice">
            <input
              type="radio"
              name="priceMode"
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
      {mode === "free" ? (
        <input type="hidden" name="price" value="0" />
      ) : (
        <label>
          {mode === "donation"
            ? "Minimum donation (EUR)"
            : "Price per person (EUR)"}
          <input
            name="price"
            inputMode="decimal"
            required
            pattern={
              mode === "paid" ? "(?=.*[1-9])" + pricePattern : pricePattern
            }
            value={mode === "donation" ? minimum : amount}
            onChange={(event) => {
              if (mode === "donation") setMinimum(event.target.value);
              else setAmount(event.target.value);
            }}
          />
          {mode === "donation" && (
            <small>Enter €0 for an optional donation.</small>
          )}
        </label>
      )}
      <small>Participants pay the coach directly at the event.</small>
    </>
  );
}

export function EventPricingSection({
  eyebrow,
  price,
  mode,
  summary,
  interactive,
  extended,
  onSave,
}: {
  eyebrow?: string;
  price: string;
  mode: GroupPriceMode;
  summary: string;
  interactive: boolean;
  extended: boolean;
  onSave: (values: Pick<DraftValues, "price" | "priceMode">) => void;
}) {
  return (
    <EventSettingsSection
      title="Pricing"
      eyebrow={eyebrow}
      summary={summary}
      icon={Tag}
      interactive={interactive}
      values={extended ? { price, priceMode: mode } : { price }}
      inlineFields={
        <>
          {extended && (
            <label>
              Pricing type
              <select name="priceMode" defaultValue={mode}>
                <option value="free">Free</option>
                <option value="paid">Paid</option>
                <option value="donation">Donation</option>
              </select>
            </label>
          )}
          <label>
            Price per person (EUR)
            <input
              name="price"
              aria-label="Price per person (EUR)"
              inputMode="decimal"
              required
              pattern={pricePattern}
              defaultValue={price}
            />
            <small>
              Enter 0 for Free or an optional donation. For Donation, enter the
              minimum contribution.
            </small>
          </label>
        </>
      }
      onSave={(form) => {
        const price = String(form.get("price"));
        const priceMode = String(form.get("priceMode"));
        const cents = euroCents(price);
        if (
          cents === null ||
          (priceMode === "paid" && cents === 0) ||
          (priceMode === "free" && cents !== 0)
        )
          return "Enter a valid EUR amount.";
        onSave(extended ? { price, priceMode } : { price });
      }}
    >
      <PriceChoices price={price} initialMode={mode} extended={extended} />
    </EventSettingsSection>
  );
}

type Capacity = Pick<
  DraftValues,
  "minimumParticipants" | "maximumParticipants"
>;

function MinParticipants({ minimum }: { minimum: string }) {
  return (
    <label>
      Minimum participants
      <input
        type="number"
        name="minimumParticipants"
        aria-label="Minimum participants"
        required
        min={1}
        max={100}
        step={1}
        defaultValue={minimum}
      />
      <small>
        Number of approved participants needed before you can confirm the event.
      </small>
    </label>
  );
}

function CapacityChoices({
  minimumParticipants,
  maximumParticipants,
  extended,
}: Capacity & { extended: boolean }) {
  const [limited, setLimited] = useState(maximumParticipants !== "unlimited");
  const [maximum, setMaximum] = useState(
    maximumParticipants === "unlimited" ? "" : maximumParticipants,
  );
  return (
    <>
      {extended && (
        <fieldset className="private-session-drawer-options">
          <legend>Total capacity</legend>
          <label className="private-session-choice">
            <input
              type="radio"
              name="capacityMode"
              checked={!limited}
              onChange={() => setLimited(false)}
            />
            <span>
              <strong>No limit</strong>
              <small>Keep accepting registrations until the deadline.</small>
            </span>
          </label>
          <label className="private-session-choice">
            <input
              type="radio"
              name="capacityMode"
              checked={limited}
              onChange={() => setLimited(true)}
            />
            <span>
              <strong>Set a limit</strong>
              <small>Cap the total number of registrations.</small>
            </span>
          </label>
        </fieldset>
      )}
      {limited ? (
        <label>
          Maximum participants
          <input
            type="number"
            name="maximumParticipants"
            required
            min={1}
            max={100}
            step={1}
            value={maximum}
            onChange={(event) => setMaximum(event.target.value)}
          />
        </label>
      ) : (
        <input type="hidden" name="maximumParticipants" value="unlimited" />
      )}
      <MinParticipants minimum={minimumParticipants} />
    </>
  );
}

function validParticipantLimit(value: string) {
  return /^\d{1,3}$/.test(value) && Number(value) >= 1 && Number(value) <= 100;
}

export function EventCapacitySection({
  eyebrow,
  capacity,
  summary,
  interactive,
  extended,
  onSave,
}: {
  eyebrow?: string;
  capacity: Capacity;
  summary: string;
  interactive: boolean;
  extended: boolean;
  onSave: (capacity: Capacity) => void;
}) {
  const { minimumParticipants, maximumParticipants } = capacity;
  return (
    <EventSettingsSection
      title="Capacity"
      eyebrow={eyebrow}
      summary={summary}
      icon={UsersRound}
      interactive={interactive}
      values={{ minimumParticipants, maximumParticipants }}
      inlineFields={
        extended ? (
          <>
            <MinParticipants minimum={minimumParticipants} />
            <label>
              Maximum participants
              <input
                name="maximumParticipants"
                aria-label="Maximum participants"
                pattern="(?:[0-9]{1,3}|unlimited)"
                defaultValue={maximumParticipants}
                required
              />
              <small>Enter a number from 1 to 100 or enter “unlimited”.</small>
            </label>
          </>
        ) : undefined
      }
      onSave={(form) => {
        const minimumParticipants = String(form.get("minimumParticipants"));
        const maximumParticipants = String(form.get("maximumParticipants"));
        if (
          !validParticipantLimit(minimumParticipants) ||
          (!(extended && maximumParticipants === "unlimited") &&
            !validParticipantLimit(maximumParticipants))
        )
          return "Enter a whole number between 1 and 100 for each limit.";
        if (
          maximumParticipants !== "unlimited" &&
          Number(minimumParticipants) > Number(maximumParticipants)
        )
          return "The minimum must be at or below the maximum.";
        onSave({ minimumParticipants, maximumParticipants });
      }}
    >
      <CapacityChoices {...capacity} extended={extended} />
    </EventSettingsSection>
  );
}
