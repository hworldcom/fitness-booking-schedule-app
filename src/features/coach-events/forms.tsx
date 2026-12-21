"use client";
import Link from "next/link";
import {
  AlignLeft,
  CalendarDays,
  ImageIcon,
  Layers,
  MapPin,
  Tag,
  UsersRound,
} from "lucide-react";
import {
  useActionState,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useFormStatus } from "react-dom";
import {
  saveCoachEventDraftAction,
  decideCoachEventAction,
} from "@/app/coach/events/actions";
import {
  coachEventHref,
  ownerIssueMessage,
  type DraftFormState,
  type DraftValues,
  berlinLocalInstant,
  berlinLocalInput,
  submittedDraftValues,
} from "./contract";
import type { CoachEventContext } from "@/events/contracts";
import type { EventBannerResult } from "@/domain/event-banners";
import {
  SessionCreationControls,
  SessionCreationDisclosure,
  SessionCreationViewSwitch,
  type SessionCreationView,
  SessionCreationPreview,
} from "@/features/session-types/session-creation-layout";
import { EventBannerEditor } from "./banner-editor";
import { SessionDescriptionTools } from "@/features/session-types/session-description-tools";
import { GROUP_DEADLINE_HOURS } from "@/domain/group-recurrence";

const subscribeToHydration = () => () => {};

function Submit({
  children,
  value,
  disabled = false,
  secondary = false,
}: {
  children: string;
  value?: string;
  disabled?: boolean;
  secondary?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={value ? "submission" : undefined}
      value={value}
      className={`button ${secondary ? "secondary" : "dark"}`}
      disabled={pending || disabled}
    >
      {pending ? "Checking saved status…" : children}
    </button>
  );
}
export function CoachEventDraftForm({
  id,
  revision,
  context,
  initial,
  permalink,
  sessionType,
  kind,
  banner,
}: {
  id: string;
  sessionType?: import("@/domain/session-types").SessionType | null;
  kind?: "class" | "event";
  banner?: EventBannerResult;
  revision: number | null;
  context: CoachEventContext;
  initial: DraftValues;
  permalink: string;
}) {
  const [selectedType, setSelectedType] = useState(sessionType?.id ?? "");
  const type =
    context.sessionTypes?.find((t) => t.id === selectedType) ??
    (sessionType?.id === selectedType ? sessionType : null);
  const [state, action, submitting] = useActionState<DraftFormState, FormData>(
    saveCoachEventDraftAction,
    { issue: null },
    permalink,
  );
  const interactive = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  const [mobileView, setMobileView] = useState<SessionCreationView>("edit");
  const editorId = useId();
  const previewId = useId();
  const values = state.values ?? initial;
  const [selectedAudience, setSelectedAudience] = useState(
    initial.audience === "community"
      ? ("community" as const)
      : ("everyone" as const),
  );
  const [weekly, setWeekly] = useState(initial.recurrenceMode === "weekly");
  const [weekdays, setWeekdays] = useState(
    () => initial.recurrenceWeekdays?.split(",") ?? [],
  );
  const descriptionField = useRef<HTMLTextAreaElement>(null);
  const [changed, setChanged] = useState<DraftValues | null>(null);
  const preview = changed ?? values;
  const venue = context.locations.find(
    ({ id }) => id === (preview.locationId || context.locations[0]?.id),
  );
  const startsAt = berlinLocalInstant(preview.startsAt);
  const timing =
    startsAt &&
    new Intl.DateTimeFormat("en", {
      timeZone: "Europe/Berlin",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(startsAt));
  const creating = revision === null;
  const label = kind === "event" ? "Event" : "Class";
  const noun = label.toLowerCase();
  const savedTypes =
    context.sessionTypes?.filter(
      (item) => item.format === "group" && !item.archived,
    ) ?? [];
  const booking = preview.maximumParticipants
    ? `${preview.minimumParticipants}–${preview.maximumParticipants} participants · ${Number(preview.price) === 0 ? "Free" : `€${preview.price} per person`}`
    : undefined;
  const sectionsOpen =
    !interactive || revision !== null || Boolean(state.issue);
  if (
    state.issue &&
    ["actor-changed", "forbidden", "signed-out"].includes(state.issue)
  )
    return (
      <section role="alert" className="coach-event-notice">
        <p>
          {ownerIssueMessage(state.issue) ??
            "Your access changed. Reload before continuing."}
        </p>
        <a href={permalink}>Reload and verify access</a>
      </section>
    );
  return (
    <form
      action={action}
      className={`coach-event-form session-creation-layout${creating ? " coach-event-creation session-creation-focused" : ""}`}
      data-mobile-view={interactive ? mobileView : undefined}
      onInvalidCapture={(event) => {
        if (!(event.target instanceof HTMLElement)) return;
        const section = event.target.closest<HTMLDetailsElement>(
          ".session-creation-disclosure",
        );
        if (section) section.open = true;
      }}
      onChange={(event) => {
        if (
          event.target instanceof HTMLInputElement &&
          event.target.type === "file"
        )
          return;
        setChanged(submittedDraftValues(new FormData(event.currentTarget)));
      }}
    >
      {interactive && (
        <SessionCreationViewSwitch
          view={mobileView}
          editorId={editorId}
          previewId={previewId}
          onChange={setMobileView}
          previewDisabled={submitting}
        />
      )}
      <div
        id={editorId}
        className="session-creation-main coach-event-editor-panel"
      >
        <SessionCreationControls
          format="group"
          groupLabel={label}
          locked={!!state.pending}
          hasChanges={!!changed}
          showFormats={creating}
          audience={selectedAudience}
          onAudienceChange={
            context.supportsCommunityAudience && !state.pending
              ? (audience) => {
                  setSelectedAudience(audience);
                  setChanged({ ...preview, audience });
                }
              : undefined
          }
        />
        {state.issue && (
          <p role="alert">
            {state.pending
              ? "Submission outcome is unverified. Retry the same submission to check it before editing."
              : ownerIssueMessage(state.issue)}{" "}
            <Link href={coachEventHref(id)}>Check saved session</Link>
          </p>
        )}
        <fieldset
          className="coach-event-draft-fields"
          disabled={!!state.pending}
        >
          <input type="hidden" name="intent" value="save-draft" />
          <input type="hidden" name="sessionId" value={id} />
          <input
            type="hidden"
            name="revision"
            value={state.revision ?? revision ?? ""}
          />
          <input type="hidden" name="actorScope" value={context.scope} />
          {context.supportsCommunityAudience && (
            <input type="hidden" name="audience" value={selectedAudience} />
          )}
          <input
            type="hidden"
            name="intendedLevel"
            value={values.intendedLevel}
          />
          <label className="session-creation-title">
            <span className={creating ? "sr-only" : undefined}>
              Session title
            </span>
            <input
              name="title"
              required
              minLength={3}
              maxLength={120}
              placeholder={`Enter ${noun} name`}
              defaultValue={values.title}
            />
          </label>
          <label className={creating ? "coach-event-input-row" : undefined}>
            {creating && <MapPin size={18} aria-hidden="true" />}
            <span>Training venue</span>
            <select
              name="locationId"
              required
              defaultValue={values.locationId || context.locations[0]?.id}
            >
              {!context.locations.some(
                (location) => location.id === values.locationId,
              ) &&
                values.locationId && (
                  <option value={values.locationId} disabled>
                    Previously selected venue is inactive — choose a current
                    venue
                  </option>
                )}
              {context.locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name} · {location.label}
                </option>
              ))}
            </select>
          </label>
          <SessionCreationDisclosure
            title="Description"
            summary={preview.description.trim() || "Add a description"}
            icon={AlignLeft}
            open={sectionsOpen}
            compact={creating}
          >
            <label>
              Description
              <textarea
                ref={descriptionField}
                name="description"
                aria-label="Description"
                aria-describedby="coach-event-description-help"
                rows={4}
                maxLength={2000}
                defaultValue={values.description}
              />
              <small id="coach-event-description-help">
                Plain text, up to 2,000 characters. Include what athletes should
                bring.
              </small>
            </label>
            <SessionDescriptionTools
              format="group"
              name={preview.title}
              description={preview.description}
              onUse={(value) => {
                const field = descriptionField.current;
                if (!field) return;
                field.value = value;
                if (field.form)
                  setChanged(submittedDraftValues(new FormData(field.form)));
              }}
            />
          </SessionCreationDisclosure>
          <label className={creating ? "coach-event-input-row" : undefined}>
            {creating && <Tag size={18} aria-hidden="true" />}
            <span>Discipline</span>
            <select
              name="discipline"
              required
              defaultValue={values.discipline || context.disciplines[0]}
            >
              {context.disciplines.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <SessionCreationDisclosure
            title="Date & time"
            summary={
              timing
                ? weekly
                  ? `Weekly from ${timing}`
                  : timing
                : "Set the schedule and registration deadline"
            }
            icon={CalendarDays}
            open={sectionsOpen}
          >
            {context.supportsRecurring && kind !== "event" && (
              <label>
                Schedule
                <select
                  name="recurrenceMode"
                  value={weekly ? "weekly" : "once"}
                  onChange={(event) =>
                    setWeekly(event.target.value === "weekly")
                  }
                >
                  <option value="once">One-time</option>
                  <option value="weekly">Recurring</option>
                </select>
              </label>
            )}
            {weekly && (
              <>
                <fieldset className="session-creation-weekdays">
                  <legend>Repeat weekly on</legend>
                  <input
                    type="hidden"
                    name="recurrenceWeekdays"
                    value={weekdays.join(",")}
                  />
                  {[
                    ["1", "Mon"],
                    ["2", "Tue"],
                    ["3", "Wed"],
                    ["4", "Thu"],
                    ["5", "Fri"],
                    ["6", "Sat"],
                    ["7", "Sun"],
                  ].map(([day, label]) => (
                    <label key={day}>
                      <input
                        type="checkbox"
                        checked={weekdays.includes(day)}
                        onChange={(event) => {
                          setWeekdays(
                            event.target.checked
                              ? [...weekdays, day].sort()
                              : weekdays.filter((value) => value !== day),
                          );
                        }}
                      />{" "}
                      {label}
                    </label>
                  ))}
                </fieldset>
                <label>
                  Last date in the series
                  <input
                    name="recurrenceUntil"
                    type="date"
                    required
                    defaultValue={values.recurrenceUntil ?? ""}
                  />
                  <small>
                    Choose an end date within 12 weeks of the first class.
                  </small>
                </label>
              </>
            )}
            <p className="coach-event-hint">
              All times use Europe/Berlin. Choose a decision deadline before the
              session starts. Times skipped or repeated when clocks change
              cannot be used.
            </p>
            <div className="coach-event-fields">
              <label>
                Starts at
                <input
                  type="datetime-local"
                  name="startsAt"
                  required
                  defaultValue={values.startsAt}
                />
              </label>
              <label>
                Ends at
                <input
                  type="datetime-local"
                  name="endsAt"
                  required
                  defaultValue={values.endsAt}
                />
              </label>
            </div>
            {weekly ? (
              <label>
                Registration closes before each class
                <input type="hidden" name="decisionDeadlineAt" value="" />
                <select
                  name="recurrenceLead"
                  defaultValue={values.recurrenceLead ?? "6"}
                >
                  {GROUP_DEADLINE_HOURS.map((hours) => (
                    <option key={hours} value={hours}>
                      {hours === 1 ? "1 hour before" : `${hours} hours before`}
                    </option>
                  ))}
                </select>
                <small>
                  Athletes choose a date. You approve requests and confirm each
                  class separately.
                </small>
              </label>
            ) : (
              <label>
                Coach decision deadline
                <input
                  type="datetime-local"
                  name="decisionDeadlineAt"
                  aria-label="Coach decision deadline"
                  aria-describedby="coach-event-deadline-help"
                  required
                  defaultValue={values.decisionDeadlineAt}
                />
                <small id="coach-event-deadline-help">
                  Without your explicit confirmation before this time, the
                  session becomes Not confirmed.
                </small>
              </label>
            )}
          </SessionCreationDisclosure>
          <SessionCreationDisclosure
            title="Participants & price"
            summary={booking ?? "Set capacity and the price per person"}
            icon={UsersRound}
            open={sectionsOpen}
          >
            <div className="coach-event-fields">
              <label>
                Minimum participants
                <input
                  type="number"
                  name="minimumParticipants"
                  required
                  min={1}
                  max={100}
                  step={1}
                  defaultValue={values.minimumParticipants}
                />
              </label>
              <label>
                Maximum participants
                <input
                  type="number"
                  name="maximumParticipants"
                  required
                  min={1}
                  max={100}
                  step={1}
                  defaultValue={values.maximumParticipants}
                />
              </label>
            </div>
            <label>
              Price per person (EUR)
              <input
                name="price"
                aria-label="Price per person (EUR)"
                aria-describedby="coach-event-price-help"
                inputMode="decimal"
                required
                pattern="(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,2})?"
                defaultValue={values.price}
              />
              <small id="coach-event-price-help">
                Enter 0 for Free, or an amount such as 15.50. Include all
                required venue/participation costs. Athletes pay you at the
                session; MovX does not collect or verify payment.
              </small>
            </label>
          </SessionCreationDisclosure>
          {(savedTypes.length > 0 || sessionType) && (
            <SessionCreationDisclosure
              title="Reusable session type"
              summary={type?.name ?? "Optional · start from a saved type"}
              icon={Layers}
              open={sectionsOpen}
            >
              <label>
                Session type
                <select
                  name="sessionTypeId"
                  value={selectedType}
                  onChange={(e) => setSelectedType(e.target.value)}
                >
                  <option value="">Custom group · no type</option>
                  {savedTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} · {t.durationMinutes} min
                      {!t.bookable ? " · Coach draft only" : ""}
                    </option>
                  ))}
                  {sessionType?.archived && (
                    <option value={sessionType.id}>
                      {sessionType.name} · Removed
                    </option>
                  )}
                </select>
              </label>
              <input
                type="hidden"
                name="sessionTypeRevision"
                value={type?.revision ?? ""}
              />
              {type && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={(e) => {
                    const form = e.currentTarget.form;
                    if (!form) return;
                    const set = (name: string, value: string) => {
                      const field = form.elements.namedItem(name);
                      if (
                        field instanceof HTMLInputElement ||
                        field instanceof HTMLTextAreaElement ||
                        field instanceof HTMLSelectElement
                      )
                        field.value = value;
                    };
                    set("title", type.name);
                    set("description", type.description);
                    if (type.defaultLocationId)
                      set("locationId", type.defaultLocationId);
                    const start = form.elements.namedItem("startsAt");
                    if (start instanceof HTMLInputElement) {
                      const instant = berlinLocalInstant(start.value);
                      if (instant)
                        set(
                          "endsAt",
                          berlinLocalInput(
                            new Date(
                              Date.parse(instant) +
                                type.durationMinutes * 60000,
                            ).toISOString(),
                          ),
                        );
                    }
                    setChanged(submittedDraftValues(new FormData(form)));
                  }}
                >
                  Use type defaults
                </button>
              )}
              {type && (
                <p>
                  Prefills title, description and default venue. Choose a start
                  first to prefill the {type.durationMinutes}-minute end.
                  Capacity, deadline and publication remain subject to
                  validation.
                </p>
              )}
            </SessionCreationDisclosure>
          )}
        </fieldset>
        <footer
          className="coach-event-editor-footer session-creation-submit"
          aria-label={`${label} actions`}
        >
          <div className="coach-event-actions coach-event-editor-actions">
            {state.pending ? (
              <Submit value={state.pending.submission ?? "draft"}>
                Retry same submission
              </Submit>
            ) : (
              <>
                <Submit value="draft" secondary>
                  Save draft
                </Submit>
                <Submit
                  value="submit"
                  disabled={
                    !context.canPublish ||
                    Boolean(type && (!type.bookable || type.archived))
                  }
                >
                  Publish
                </Submit>
              </>
            )}
            {!creating && <Link href="/coach/events">Back to Activities</Link>}
          </div>
        </footer>
        <p className="coach-event-editor-note">
          Publishing opens registration and reserves the time. Confirm each{" "}
          {weekly ? "date" : "session"} separately.
        </p>
      </div>
      <SessionCreationPreview
        id={previewId}
        kind={label}
        title={preview.title}
        description={preview.description}
        venue={venue?.name}
        timing={timing || "Set a date and time"}
        booking={booking}
      >
        {banner && !state.pending ? (
          <EventBannerEditor eventId={id} initial={banner} />
        ) : (
          creating && (
            <div className="coach-event-cover-note">
              <ImageIcon size={22} aria-hidden="true" />
              <div>
                <strong>Cover photo</strong>
                <p>Save a draft to add your photo.</p>
              </div>
            </div>
          )
        )}
      </SessionCreationPreview>
    </form>
  );
}
export function CoachEventDecisionForm({
  id,
  scope,
  revision,
  intent,
  label,
  acknowledgement,
  registrationId,
}: {
  id: string;
  scope: string;
  revision: number;
  intent:
    | "publish"
    | "confirm"
    | "cancel"
    | "delete-draft"
    | "approve-registration"
    | "decline-registration";
  registrationId?: string;
  label: string;
  acknowledgement: string;
}) {
  return (
    <form action={decideCoachEventAction} className="coach-event-decision">
      <input type="hidden" name="intent" value={intent} />
      {registrationId && (
        <input type="hidden" name="registrationId" value={registrationId} />
      )}
      <input type="hidden" name="sessionId" value={id} />
      <input type="hidden" name="actorScope" value={scope} />
      {(intent === "publish" || intent === "delete-draft") && (
        <input type="hidden" name="revision" value={revision} />
      )}
      {intent === "publish" ? (
        <input type="hidden" name="acknowledge" value="yes" />
      ) : (
        <label className="coach-event-ack">
          <input type="checkbox" name="acknowledge" value="yes" required />
          <span>{acknowledgement}</span>
        </label>
      )}
      <Submit>{label}</Submit>
    </form>
  );
}
