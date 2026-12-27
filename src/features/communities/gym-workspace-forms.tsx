"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type FormEventHandler,
} from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  DEFAULT_GYM_CLASS_CAPACITY,
  GYM_INVITATION_PREFIX,
  GYM_TIME_ZONE,
  gymMoney,
  gymSelectionKey,
  gymStartingRate,
  gymWorkspacePath,
  type GymOffer,
  type GymTeamMember,
  type OwnedGymAppointment,
  type OwnedGymClass,
} from "@/domain/gym-workspace";
import { localDateTimeValue } from "@/domain/coaches";
import type { GymSaveState } from "@/app/gym-workspace/actions";
import { CalendarDays, Tag, UsersRound } from "lucide-react";
import {
  ACTIVITY_PREVIEW_COVER,
  ActivityPriceChoice,
  SessionCreationDisclosure,
  SessionCreationPreview,
} from "@/features/session-types/session-creation-layout";
import { ActivityDateTimeField } from "@/features/session-types/session-start-field";
import { berlinLocalInstant } from "@/features/coach-events/contract";
import { DEFAULT_APPOINTMENT_COVER, DEFAULT_EVENT_COVER } from "@/features/session-types/activity-cover";
import {
  ActivityCoverControl,
  ActivityGalleryControls,
  useActivityPhotoRail,
  useActivityPhotoSubmission,
} from "@/features/event-photos/activity-rail";

type Action = (state: GymSaveState, form: FormData) => Promise<GymSaveState>;
const subscribeToHydration = () => () => {};

export function GymSaveForm({
  save,
  operation,
  id,
  revision,
  children,
  className = "gym-fields",
  onSubmit,
  locked = false,
  feedback,
}: {
  save: Action;
  operation: string;
  id?: string;
  revision?: number;
  children: ReactNode;
  className?: string;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  locked?: boolean;
  feedback?: ReactNode;
}) {
  const [state, dispatch, pending] = useActionState(save, { error: null });
  return (
    <form action={dispatch} className={className} onSubmit={onSubmit}>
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
        disabled={pending || locked}
        className="gym-form-fields"
        aria-busy={pending}
      >
        {children}
      </fieldset>
      {feedback}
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
  save: initialSave,
  publishAfterPhotos: initialPublish,
  gymId,
  id: initialId,
  item,
  team,
  kind,
}: {
  save: Action;
  publishAfterPhotos: Action;
  gymId: string;
  id: string;
  item?: OwnedGymClass;
  team: readonly GymTeamMember[];
  kind: "class" | "event";
}) {
  const [{ id, save, publishAfterPhotos }] = useState(() => ({
    id: initialId,
    save: initialSave,
    publishAfterPhotos: initialPublish,
  }));
  const [draft, setDraft] = useState({
    name: item?.name ?? "",
    description: item?.description ?? "",
    localStart: item ? localDateTimeValue(item.startsAt, GYM_TIME_ZONE) : "",
    instructorId: item?.instructorId ?? "",
    durationMinutes: item?.durationMinutes.toString() ?? "60",
    capacity: (item?.capacity ?? DEFAULT_GYM_CLASS_CAPACITY).toString(),
    price: item ? (item.amountCents / 100).toFixed(2) : "0",
    paid: (item?.amountCents ?? 0) > 0,
    published: item?.published ?? true,
  });
  const interactive = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  const label = kind === "event" ? "Event" : "Class";
  const router = useRouter();
  const draftHref = `${gymWorkspacePath("activities", gymId)}&edit=${id}`;
  const [photoError, setPhotoError] = useState<string | null>(null);
  const rail = useActivityPhotoRail({ eventId: id, gymId }, !!item);
  const photos = useActivityPhotoSubmission(
    rail,
    async (payload) => {
      const form = new FormData();
      for (const [key, value] of payload) form.append(key, value);
      form.set("photoStage", "yes");
      const result = await save({ error: null }, form);
      setPhotoError(result.error);
      return { revision: result.photoRevision, retry: result.retryPhotos };
    },
    async (payload, revision) => {
      if (payload.get("submission") === "draft" || payload.get("published") !== "true") {
        router.push(draftHref);
        return;
      }
      const form = new FormData();
      for (const [key, value] of payload) form.append(key, value);
      form.set("revision", String(revision));
      form.set("finishPhotos", "yes");
      const result = await publishAfterPhotos({ error: null }, form);
      if (result.location) router.push(result.location);
      else {
        setPhotoError(result.error);
        return false;
      }
    },
  );
  const locked = photos.busy || photos.retrying;
  const instructor = team.find(({ id }) => id === draft.instructorId);
  const startsAt = berlinLocalInstant(draft.localStart);
  const timing = startsAt
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: GYM_TIME_ZONE,
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(startsAt))
    : undefined;
  const { paid } = draft;
  const price = paid
    ? Number(draft.price.replace(",", ".")) > 0
      ? `€${draft.price} per person`
      : "Set the price per person"
    : "Free";
  const capacity = draft.capacity
    ? `${draft.capacity} ${draft.capacity === "1" ? "spot" : "spots"}`
    : undefined;
  return (
    <div className="gym-activity-creation">
      <GymSaveForm
        save={save}
        operation="class"
        id={id}
        revision={item?.revision ?? 0}
        locked={locked}
        onSubmit={(event) => {
          if (rail.working && !photos.retrying) {
            event.preventDefault();
            return;
          }
          setPhotoError(null);
          photos.onSubmit(event);
        }}
        feedback={
          <>
            {photos.busy && <p role="status">Saving activity and photos…</p>}
            {(photoError || photos.message || (photos.retrying && !photos.busy && rail.message)) && (
              <p role="alert" className="gym-form-error">{photoError || photos.message || rail.message}</p>
            )}
            {photos.retrying && !photos.busy && (
              <div className="gym-form-feedback">
                <button type="submit" className="gym-action">Retry photo save</button>
                {photos.draftSaved && <Link href={draftHref}>Open saved draft</Link>}
              </div>
            )}
          </>
        }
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
            onChange={(event) =>
              setDraft({ ...draft, name: event.target.value })
            }
          />
        </label>
        {kind === "event" && (
          <>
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
          </>
        )}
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
        <SessionCreationDisclosure
          title="Date and time"
          summary={timing ?? "Set the schedule"}
          icon={CalendarDays}
          open={!interactive || !!item}
        >
          <ActivityDateTimeField
            name="localStart"
            value={draft.localStart}
            savedValue={item && localDateTimeValue(item.startsAt, GYM_TIME_ZONE)}
            label={interactive ? "Start" : "Starts in Berlin"}
            interactive={interactive}
            onChange={(localStart) =>
              setDraft((current) => ({ ...current, localStart }))
            }
          />
          <small>Europe/Berlin</small>
          <label className="gym-field">
            Duration in minutes
            <select
              name="durationMinutes"
              aria-label="Duration in minutes"
              required
              value={draft.durationMinutes}
              onChange={(event) =>
                setDraft({ ...draft, durationMinutes: event.target.value })
              }
            >
              {item && Number(draft.durationMinutes) % 15 !== 0 && (
                <option value={item.durationMinutes}>{item.durationMinutes} (existing)</option>
              )}
              {Array.from({ length: 12 }, (_, index) => (index + 1) * 15).map(
                (duration) => <option key={duration} value={duration}>{duration}</option>,
              )}
            </select>
          </label>
        </SessionCreationDisclosure>
        <SessionCreationDisclosure
          title="Pricing"
          summary={price}
          icon={Tag}
          open={!interactive || !!item}
        >
          {interactive && (
            <ActivityPriceChoice
              paid={paid}
              onChange={(enabled) => {
                if (enabled !== paid)
                  setDraft((current) => ({
                    ...current,
                    price: enabled ? "" : "0",
                    paid: enabled,
                  }));
              }}
            />
          )}
          <label
            className="gym-field activity-price-amount"
            hidden={interactive && !paid}
          >
            Price in EUR
            <input
              name="price"
              inputMode="decimal"
              required
              pattern={
                interactive && paid
                  ? "(?=.*[1-9])[0-9]{1,5}(?:[.,][0-9]{1,2})?"
                  : undefined
              }
              value={draft.price}
              onChange={(event) =>
                setDraft({ ...draft, price: event.target.value })
              }
            />
          </label>
        </SessionCreationDisclosure>
        <SessionCreationDisclosure
          title="Capacity"
          summary={capacity ?? "Set capacity"}
          icon={UsersRound}
          open={!interactive || !!item}
        >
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
        </SessionCreationDisclosure>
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
        {!item && (
          <button className="gym-action" type="submit" name="submission" value="draft">
            Save draft
          </button>
        )}
      </GymSaveForm>
      <SessionCreationPreview
        kind={label}
        title={draft.name}
        description={draft.description}
        timing={
          timing && draft.durationMinutes
            ? `${timing} · ${draft.durationMinutes} min`
            : (timing ?? "Set a date and time")
        }
        venue={instructor?.name}
        price={price}
        capacity={capacity}
        cover={rail.cover ?? undefined}
        fallbackCover={kind === "event" ? DEFAULT_EVENT_COVER : ACTIVITY_PREVIEW_COVER}
        coverAction={interactive && <ActivityCoverControl rail={rail} disabled={locked} />}
        photoControls={interactive && <ActivityGalleryControls rail={rail} disabled={locked} />}
      />
    </div>
  );
}

export function useGymAppointmentPhotos({
  gymId,
  initialId,
  saved,
  initialSave,
  initialPublish,
}: {
  gymId: string;
  initialId: string;
  saved: boolean;
  initialSave: Action;
  initialPublish?: Action;
}) {
  const [{ id, save, publish }] = useState(() => ({
    id: initialId, save: initialSave, publish: initialPublish,
  }));
  const router = useRouter();
  const rail = useActivityPhotoRail({ eventId: id, gymId, appointment: publish ? "linked" : "owned" }, saved);
  const [error, setError] = useState<string | null>(null);
  const workspaceHref = gymWorkspacePath("appointments", gymId);
  const draftHref = `${workspaceHref}&edit=${id}`;
  const photos = useActivityPhotoSubmission(
    rail,
    async (payload) => {
      const form = new FormData();
      for (const [key, value] of payload) form.append(key, value);
      form.set("photoStage", "yes");
      const result = await save({ error: null }, form);
      setError(result.error);
      return { revision: result.photoRevision, retry: result.retryPhotos };
    },
    async (payload, revision) => {
      if (!publish || payload.get("published") !== "true") {
        router.push(workspaceHref);
        return;
      }
      const form = new FormData();
      for (const [key, value] of payload) form.append(key, value);
      form.set("revision", String(revision));
      form.set("finishPhotos", "yes");
      const result = await publish({ error: null }, form);
      if (result.location) router.push(result.location);
      else {
        setError(result.error);
        return false;
      }
    },
  );
  const locked = photos.busy || photos.retrying;
  const feedback = (
    <>
      {photos.busy && <p role="status">Saving appointment and photos…</p>}
      {(error || photos.message || (photos.retrying && !photos.busy && rail.message)) && (
        <p role="alert" className="gym-form-error">{error || photos.message || rail.message}</p>
      )}
      {photos.retrying && !photos.busy && (
        <div className="gym-form-feedback">
          <button type="submit" className="gym-action">Retry photo save</button>
          {photos.draftSaved && <Link href={draftHref}>Open saved draft</Link>}
        </div>
      )}
    </>
  );
  return {
    id,
    save,
    rail,
    locked,
    feedback,
    onSubmit: (event: Parameters<typeof photos.onSubmit>[0]) => {
      if (rail.working && !photos.retrying) {
        event.preventDefault();
        return;
      }
      setError(null);
      photos.onSubmit(event);
    },
  };
}

export function GymAppointmentEditor({
  save: initialSave,
  publishAfterPhotos,
  gymId,
  id: initialId,
  appointment,
  offers,
  location,
  providerName,
}: {
  save: Action;
  publishAfterPhotos: Action;
  gymId: string;
  id: string;
  appointment?: OwnedGymAppointment;
  offers: readonly GymOffer[];
  location: string;
  providerName: string;
}) {
  const { id, save, rail, locked, feedback, onSubmit } = useGymAppointmentPhotos({
    gymId, initialId, saved: !!appointment, initialSave, initialPublish: publishAfterPhotos,
  });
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
  const rates = selectedOffers.flatMap((offer) => {
    const rate = gymStartingRate(offer);
    return rate ? [rate.amountCents] : [];
  });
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
              <label className="gym-field">
                Type
                <input value="Personal Training" readOnly />
              </label>
              <p>
                <strong>Service provider</strong>
                <br />
                {providerName}
              </p>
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
              locked={locked}
              onSubmit={onSubmit}
              feedback={feedback}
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
        <SessionCreationPreview
          kind="Appointment"
          title={name}
          description={description}
          venue={location}
          price={rates.length
            ? `Starting rates from ${gymMoney(Math.min(...rates))}`
            : undefined}
          booking={selectedOffers.length
            ? `${selectedOffers.length} ${selectedOffers.length === 1 ? "coach" : "coaches"}`
            : "Select coaches to feature"}
          fallbackCover={DEFAULT_APPOINTMENT_COVER}
          cover={rail.cover ?? undefined}
          coverAction={<ActivityCoverControl rail={rail} disabled={locked} />}
          photoControls={<ActivityGalleryControls rail={rail} disabled={locked} />}
        />
      </div>
    </>
  );
}
