"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_GYM_CLASS_CAPACITY,
  GYM_INVITATION_PREFIX,
  GYM_TIME_ZONE,
  gymSelectionKey,
  gymStartingRate,
  type GymOffer,
  type GymTeamMember,
  type OwnedGymAppointment,
  type OwnedGymClass,
} from "@/domain/gym-workspace";
import { localDateTimeValue } from "@/domain/coaches";
import type { GymSaveState } from "@/app/gym-workspace/actions";
import { GymListingCard } from "./gym-listing";

type Action = (state: GymSaveState, form: FormData) => Promise<GymSaveState>;

export function GymSaveForm({
  save,
  operation,
  id,
  revision,
  children,
  className = "gym-fields",
}: {
  save: Action;
  operation: string;
  id?: string;
  revision?: number;
  children: ReactNode;
  className?: string;
}) {
  const [state, dispatch, pending] = useActionState(save, { error: null });
  return (
    <form action={dispatch} className={className}>
      <input type="hidden" name="operation" value={operation} />
      {id && <input type="hidden" name="id" value={id} />}
      {revision !== undefined && (
        <input type="hidden" name="revision" value={revision} />
      )}
      {state.error && (
        <p role="alert" className="gym-form-error">
          {state.error}
        </p>
      )}
      <fieldset
        disabled={pending}
        className="gym-form-fields"
        aria-busy={pending}
      >
        {children}
      </fieldset>
    </form>
  );
}

export function GymTeamTextForm({
  save,
  label,
  id,
  revision,
  invite = false,
}: {
  save: Action;
  label: string;
  id: string;
  revision?: number;
  invite?: boolean;
}) {
  const [value, setValue] = useState("");
  return (
    <GymSaveForm
      save={save}
      operation={invite ? "invite" : "add-team"}
      id={id}
      revision={revision}
    >
      <label className="gym-field">
        {label}
        <input
          name={invite ? "email" : "name"}
          type={invite ? "email" : "text"}
          minLength={invite ? undefined : 2}
          maxLength={invite ? 254 : 80}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          required
        />
      </label>
      <button className="gym-action primary" type="submit">
        {invite ? "Create invite link" : "Add coach"}
      </button>
    </GymSaveForm>
  );
}

export function CopyGymInvitation({ id }: { id: string }) {
  const [status, setStatus] = useState("");
  const href = GYM_INVITATION_PREFIX + id;
  return (
    <div className="gym-actions">
      <a className="gym-action" href={href} target="_blank" rel="noreferrer">
        Open invite
      </a>
      <button
        className="gym-action"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(
              new URL(href, window.location.origin).href,
            );
            setStatus("Invite link copied.");
          } catch {
            setStatus("Copy the address from the invite page.");
          }
        }}
      >
        Copy link
      </button>
      {status && <span role="status">{status}</span>}
    </div>
  );
}

export function GymClassForm({
  save,
  id,
  item,
  team,
  kind,
}: {
  save: Action;
  id: string;
  item?: OwnedGymClass;
  team: readonly GymTeamMember[];
  kind: "class" | "event";
}) {
  const [draft, setDraft] = useState({
    name: item?.name ?? "",
    description: item?.description ?? "",
    localStart: item ? localDateTimeValue(item.startsAt, GYM_TIME_ZONE) : "",
    instructorId: item?.instructorId ?? "",
    durationMinutes: item?.durationMinutes.toString() ?? "60",
    capacity: (item?.capacity ?? DEFAULT_GYM_CLASS_CAPACITY).toString(),
    price: item ? (item.amountCents / 100).toFixed(2) : "0",
    published: item?.published ?? true,
  });
  const label = kind === "event" ? "Event" : "Class";
  return (
    <GymSaveForm
      save={save}
      operation="class"
      id={id}
      revision={item?.revision ?? 0}
    >
      <input type="hidden" name="kind" value={kind} />
      <label className="gym-field">
        {label} name
        <input
          name="name"
          required
          minLength={2}
          maxLength={80}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
      </label>
      {kind === "event" && (
        <label className="gym-field">
          Description
          <textarea
            name="description"
            rows={4}
            maxLength={2000}
            value={draft.description}
            onChange={(event) =>
              setDraft({ ...draft, description: event.target.value })
            }
          />
        </label>
      )}
      <label className="gym-field">
        Starts in Berlin
        <input
          name="localStart"
          type="datetime-local"
          required
          value={draft.localStart}
          onChange={(event) =>
            setDraft({ ...draft, localStart: event.target.value })
          }
        />
      </label>
      <label className="gym-field">
        Instructor
        <select
          name="instructorId"
          required
          value={draft.instructorId}
          onChange={(event) =>
            setDraft({ ...draft, instructorId: event.target.value })
          }
        >
          <option value="">Choose an instructor</option>
          {team.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </select>
      </label>
      <div className="gym-split-fields">
        <label className="gym-field">
          Duration in minutes
          <input
            name="durationMinutes"
            type="number"
            min={15}
            max={180}
            required
            value={draft.durationMinutes}
            onChange={(event) =>
              setDraft({ ...draft, durationMinutes: event.target.value })
            }
          />
        </label>
        <label className="gym-field">
          Price in EUR
          <input
            name="price"
            inputMode="decimal"
            required
            value={draft.price}
            onChange={(event) =>
              setDraft({ ...draft, price: event.target.value })
            }
          />
        </label>
      </div>
      <label className="gym-field">
        Capacity
        <input
          name="capacity"
          type="number"
          min={1}
          max={100}
          required
          value={draft.capacity}
          onChange={(event) =>
            setDraft({ ...draft, capacity: event.target.value })
          }
        />
      </label>
      <label className="gym-inline-field">
        <input
          type="checkbox"
          checked={draft.published}
          onChange={(event) =>
            setDraft({ ...draft, published: event.target.checked })
          }
        />
        Show on the gym profile
      </label>
      <input type="hidden" name="published" value={String(draft.published)} />
      <button className="gym-action primary" type="submit">
        {item ? "Save" : "Create"} {kind}
      </button>
    </GymSaveForm>
  );
}

export function GymAppointmentEditor({
  save,
  id,
  appointment,
  offers,
  location,
}: {
  save: Action;
  id: string;
  appointment?: OwnedGymAppointment;
  offers: readonly GymOffer[];
  location: string;
}) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState(appointment?.name ?? "");
  const [description, setDescription] = useState(
    appointment?.description ?? "",
  );
  const [selected, setSelected] = useState(
    Object.fromEntries(
      (appointment?.selections ?? []).map((offer) => [
        offer.memberId,
        gymSelectionKey(offer),
      ]),
    ),
  );
  const [error, setError] = useState("");
  const stage = useRef<HTMLHeadingElement>(null);
  const changedStep = useRef(false);
  useEffect(() => {
    if (changedStep.current) stage.current?.focus();
  }, [step]);

  const selectedOffers = offers.filter(
    (offer) => selected[offer.memberId] === gymSelectionKey(offer),
  );
  const options = Object.groupBy(offers, (offer) => offer.memberId);

  function goTo(next: number) {
    changedStep.current = true;
    setError("");
    setStep(next);
  }
  return (
    <>
      <ol className="gym-steps" aria-label="Appointment creation progress">
        {["Details", "Coaches", "Preview"].map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined}>
            {label}
          </li>
        ))}
      </ol>
      <div className="gym-editor-grid">
        <section className="gym-workspace-card">
          {step === 0 && (
            <form
              className="gym-fields"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim().length < 2) {
                  setError(
                    "Enter an appointment name with at least two characters.",
                  );
                  event.currentTarget.querySelector("input")?.focus();
                  return;
                }
                goTo(1);
              }}
            >
              <h2 tabIndex={-1} ref={stage}>
                Appointment details
              </h2>
              <label className="gym-field">
                Name
                <input
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="gym-field">
                Description
                <textarea
                  maxLength={1000}
                  rows={4}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </label>
              <p>
                <strong>Location</strong>
                <br />
                {location}
              </p>
              {error && (
                <p role="alert" className="gym-form-error">
                  {error}
                </p>
              )}
              <button className="gym-action primary" type="submit">
                Continue to coaches
              </button>
            </form>
          )}
          {step === 1 && (
            <form
              className="gym-fields"
              onSubmit={(event) => {
                event.preventDefault();
                if (!selectedOffers.length) {
                  setError("Choose at least one coach offer.");
                  event.currentTarget.querySelector("select")?.focus();
                  return;
                }
                goTo(2);
              }}
            >
              <h2 tabIndex={-1} ref={stage}>
                Choose coaches
              </h2>
              <p>
                Each coach manages their own session and hours at your location.
              </p>
              {appointment &&
                appointment.selections.some(
                  (selection) =>
                    !offers.some(
                      (offer) =>
                        gymSelectionKey(offer) === gymSelectionKey(selection),
                    ),
                ) && (
                  <p role="status">
                    Some saved offers are unavailable. Review the current coach
                    selection.
                  </p>
                )}
              {Object.values(options).map((coachOffers) => {
                if (!coachOffers?.length) return null;
                const [coach] = coachOffers;
                const chosen = coachOffers.find(
                  (offer) =>
                    gymSelectionKey(offer) === selected[coach.memberId],
                );
                const rate = chosen && gymStartingRate(chosen);
                return (
                  <label className="gym-field" key={coach.memberId}>
                    {coach.coachName}
                    <select
                      value={chosen ? gymSelectionKey(chosen) : ""}
                      onChange={(event) =>
                        setSelected({
                          ...selected,
                          [coach.memberId]: event.target.value,
                        })
                      }
                    >
                      <option value="">Do not list this coach</option>
                      {coachOffers.map((offer) => (
                        <option
                          key={offer.typeId}
                          value={gymSelectionKey(offer)}
                        >
                          {offer.typeName} · {offer.durationMinutes} min
                        </option>
                      ))}
                    </select>
                    {rate && <small>{rate.label}</small>}
                  </label>
                );
              })}
              {offers.length === 0 && (
                <p>
                  Link a coach in Team and ask them to offer a private session
                  at this gym.
                </p>
              )}
              {error && (
                <p role="alert" className="gym-form-error">
                  {error}
                </p>
              )}
              <div className="gym-actions">
                <button
                  className="gym-action"
                  type="button"
                  onClick={() => goTo(0)}
                >
                  Back
                </button>
                <button className="gym-action primary" type="submit">
                  Continue to preview
                </button>
              </div>
            </form>
          )}
          {step === 2 && (
            <GymSaveForm
              save={save}
              operation="appointment"
              id={id}
              revision={appointment?.revision ?? 0}
            >
              <h2 tabIndex={-1} ref={stage}>
                Review appointment
              </h2>
              <input type="hidden" name="name" value={name} />
              <input type="hidden" name="description" value={description} />
              <ul className="gym-review-list">
                {selectedOffers.map((offer) => (
                  <li key={offer.memberId}>
                    <input
                      type="hidden"
                      name="selection"
                      value={gymSelectionKey(offer)}
                    />
                    <strong>{offer.coachName}</strong> · {offer.typeName} ·{" "}
                    {offer.durationMinutes} min
                  </li>
                ))}
              </ul>
              <div className="gym-actions">
                <button
                  className="gym-action"
                  type="button"
                  onClick={() => goTo(1)}
                >
                  Back
                </button>
                <button
                  className="gym-action"
                  type="submit"
                  name="published"
                  value="false"
                >
                  Save draft
                </button>
                <button
                  className="gym-action primary"
                  type="submit"
                  name="published"
                  value="true"
                >
                  Publish appointment
                </button>
              </div>
            </GymSaveForm>
          )}
        </section>
        <aside aria-label="Listing preview">
          <p className="gym-eyebrow">Listing preview</p>
          <GymListingCard
            name={name.trim()}
            description={description.trim()}
            offers={selectedOffers}
          />
        </aside>
      </div>
    </>
  );
}
