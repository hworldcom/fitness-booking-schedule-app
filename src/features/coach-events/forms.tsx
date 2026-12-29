"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlignLeft, MapPin, Tag } from "lucide-react";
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
  publishCoachActivityWithPhotos,
} from "@/app/coach/events/actions";
import {
  coachEventHref,
  type DraftFormState,
  type DraftValues,
  euroCents,
  submittedDraftValues,
} from "@/events/owner-form";
import { ownerIssueMessage } from "./contract";
import { berlinLocalInstant } from "@/domain/berlin-time";
import type { CoachEventContext } from "@/events/contracts";
import { GROUP_PRICE_MODES, groupPriceMode } from "@/domain/group-sessions";
import type { EventBannerResult } from "@/domain/event-banners";
import { eventPrice } from "@/features/events/event-contract";
import {
  SessionCreationControls,
  SessionCreationDisclosure,
  SessionCreationViewSwitch,
  type SessionCreationView,
  SessionCreationPreview,
} from "@/features/session-types/session-creation-layout";
import {
  DEFAULT_CLASS_COVER,
  DEFAULT_EVENT_COVER,
} from "@/components/activities/activity-cover";
import {
  ActivityCoverControl,
  ActivityGalleryControls,
  useActivityPhotoRail,
  useActivityPhotoSubmission,
} from "@/features/event-photos/activity-rail";
import {
  EventCapacitySection,
  EventPricingSection,
} from "./event-terms-sections";
import { EventTimingSection } from "./event-timing-section";
import { SessionDescriptionTools } from "@/features/session-types/session-description-tools";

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
  banner,
  kind = "event",
}: {
  id: string;
  banner?: EventBannerResult;
  kind?: "class" | "event";
  revision: number | null;
  context: CoachEventContext;
  initial: DraftValues;
  permalink: string;
}) {
  const [formState, action, submitting] = useActionState<DraftFormState, FormData>(
    saveCoachEventDraftAction,
    { issue: null },
    permalink,
  );
  const router = useRouter();
  const [photoState, setPhotoState] = useState<DraftFormState | null>(null);
  const state = photoState ?? formState;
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
  const label = kind === "class" ? "Class" : "Event";
  const cents = euroCents(preview.price);
  const mode =
    GROUP_PRICE_MODES.find((option) => option === preview.priceMode) ??
    groupPriceMode(cents ?? 0);
  const price =
    cents === null ||
    (mode === "paid" && cents === 0) ||
    (mode === "free" && cents !== 0)
      ? "Set the price per person"
      : eventPrice(cents, mode);
  const capacity =
    preview.maximumParticipants === "unlimited"
      ? `No limit · Minimum ${preview.minimumParticipants} to confirm`
      : preview.minimumParticipants &&
          preview.maximumParticipants &&
          Number(preview.minimumParticipants) <=
            Number(preview.maximumParticipants)
        ? `${preview.minimumParticipants}–${preview.maximumParticipants} participants`
        : undefined;
  const rail = useActivityPhotoRail({ eventId: id }, !creating, banner);
  const photos = useActivityPhotoSubmission(
    rail,
    async (payload, retry) => {
      const form = new FormData();
      for (const [key, value] of payload) form.append(key, value);
      form.set("photoStage", "yes");
      if (retry) form.set("resumePhotoStage", "yes");
      const result = await saveCoachEventDraftAction({ issue: null }, form);
      setPhotoState(result);
      return { revision: result.photoRevision, retry: !!result.pending };
    },
    async (form, savedRevision) => {
      const path = form.get("submission") === "submit"
        ? await publishCoachActivityWithPhotos(id, context.scope, savedRevision)
        : coachEventHref(id);
      router.push(path);
    },
  );
  const locked = !!state.pending || photos.busy || photos.retrying;
  const sectionsOpen =
    !interactive || revision !== null || Boolean(state.issue);
  function applySettings(next: Partial<DraftValues>) {
    setChanged((current) => ({ ...(current ?? values), ...next }));
  }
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
      onSubmit={(event) => {
        if (rail.working && !photos.retrying) {
          event.preventDefault();
          return;
        }
        photos.onSubmit(event);
        if (!event.defaultPrevented) setPhotoState(null);
      }}
      className={`coach-event-form session-creation-layout${creating ? " coach-event-creation session-creation-focused" : ""}`}
      data-mobile-view={interactive ? mobileView : undefined}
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
          previewDisabled={submitting || photos.busy}
        />
      )}
      <div
        id={editorId}
        className="session-creation-main coach-event-editor-panel"
      >
        <SessionCreationControls
          format={kind}
          locked={locked}
          hasChanges={!!changed}
          showFormats={creating}
          audience={selectedAudience}
          onAudienceChange={
            context.supportsCommunityAudience && !locked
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
          disabled={locked}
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
              placeholder={`Enter ${kind} name`}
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
          <div className={interactive ? "private-session-sections" : undefined}>
            <EventTimingSection
              kind={kind}
              timing={preview}
              summary={timing ?? "Set the schedule and registration deadline"}
              saved={initial}
              interactive={interactive}
              onSave={applySettings}
            />
            <EventPricingSection
              eyebrow={label}
              price={preview.price}
              mode={mode}
              summary={price}
              interactive={interactive}
              extended={context.supportsEventTerms === true}
              onSave={applySettings}
            />
            <EventCapacitySection
              eyebrow={label}
              capacity={preview}
              summary={capacity ?? "Set the participant limits"}
              interactive={interactive}
              extended={context.supportsEventTerms === true}
              onSave={applySettings}
            />
          </div>
        </fieldset>
        {(photos.message || photos.draftSaved && photos.retrying && !photos.busy) && (
          <p role="alert">
            {photos.message || rail.message}{" "}
            {photos.draftSaved && <Link href={coachEventHref(id)}>Open saved draft</Link>}
          </p>
        )}
        <footer
          className="coach-event-editor-footer session-creation-submit"
          aria-label={`${label} actions`}
        >
          <div className="coach-event-actions coach-event-editor-actions">
            {photos.busy ? (
              <span role="status">Saving activity and photos…</span>
            ) : photos.retrying ? (
              <Submit value="draft">Retry photo save</Submit>
            ) : state.pending ? (
              <Submit value={state.pending.submission ?? "draft"}>
                Retry same submission
              </Submit>
            ) : (
              <>
                <Submit value="draft" disabled={rail.working} secondary>
                  Save draft
                </Submit>
                <Submit value="submit" disabled={!context.canPublish || rail.working}>
                  Publish
                </Submit>
              </>
            )}
            {!creating && <Link href="/coach/events">Back to Activities</Link>}
          </div>
        </footer>
        <p className="coach-event-editor-note">
          Publishing opens registration and reserves the time. Confirm the{" "}
          {kind} separately after reviewing requests.
        </p>
      </div>
      <SessionCreationPreview
        id={previewId}
        kind={label}
        title={preview.title}
        description={preview.description}
        venue={venue?.name}
        timing={timing || "Set a date and time"}
        price={price}
        capacity={capacity}
        cover={rail.cover ?? undefined}
        fallbackCover={kind === "event" ? DEFAULT_EVENT_COVER : DEFAULT_CLASS_COVER}
        coverAction={interactive && <ActivityCoverControl rail={rail} disabled={locked || submitting} />}
        photoControls={interactive && <ActivityGalleryControls rail={rail} disabled={locked || submitting} />}
      />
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
