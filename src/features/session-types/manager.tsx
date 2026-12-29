"use client";
import Link from "next/link";
import { AlignLeft, MapPin } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  ActivityCoverControl,
  ActivityGalleryControls,
  useActivityPhotoRail,
  useActivityPhotoSave,
} from "@/features/event-photos/activity-rail";
import { requestEventPhotoSnapshot } from "@/features/event-photos/editor";
import type { CoachBannerImage } from "@/domain/coach-website";
import type { EventPhotoTarget } from "@/domain/event-photos";
import { SessionActorBoundary } from "./actor-boundary";
import { DEFAULT_APPOINTMENT_COVER } from "@/components/activities/activity-cover";
import {
  SessionCreationControls,
  SessionCreationDisclosure,
  SessionCreationPreview,
  SessionCreationViewSwitch,
  type SessionCreationView,
} from "./session-creation-layout";
import {
  PrivateSessionSections,
  privateSessionTimingLabel,
  type AppointmentProvider,
} from "./private-session-sections";
import {
  DEFAULT_PRIVATE_SESSION_SETTINGS,
  privateSessionPriceLabel,
} from "@/domain/private-session-settings";
import { SessionDescriptionTools } from "./session-description-tools";
import {
  ListingPublishedDialog,
  type PublishedListing,
} from "./listing-published";
import { useRefreshOnReturn } from "@/components/use-refresh-on-return";
import { useAssistantCommit } from "@/components/use-assistant-commit";
import {
  COACH_APPOINTMENT_TYPES_HREF as sessionTypesHref,
  COACH_AVAILABILITY_HREF,
} from "@/domain/coach-workspace";
import { AppointmentCreateMenu } from "@/components/booking-site-first-session";

import {
  SESSION_DURATIONS,
  type SessionType,
  type SessionTypeCommand,
  type SessionTypeResult,
} from "@/domain/session-types";
import "./session-types.css";

type SaveCommand = SessionTypeCommand & { action: "save"; id: string; bookable: boolean };
type AppointmentPhotoSave = { command: SaveCommand; publicationId: string };

const errors = {
  invalid:
    "Review the session details, date, venue, pricing and capacity, then try again.",
  conflict: "This type changed. Reload the catalog before editing again.",
  forbidden: "Your coach access has changed. Reload to check your access.",
  "signed-out": "Sign in to manage your session types.",
  unavailable:
    "We couldn’t verify the save. Retry the same action or reload to check.",
  "not-found": "This session type is no longer available.",
};
function emptyType(): SessionType {
  return {
    id: crypto.randomUUID(),
    format: "private",
    name: "",
    description: "",
    color: "#2563eb",
    durationMinutes: 60,
    defaultLocationId: null,
    bookable: true,
    archived: false,
    revision: -1,
  };
}
export function SessionTypeManager({
  embedded = false,
  startPrivate = false,
  provider,
}: {
  embedded?: boolean;
  startPrivate?: boolean;
  provider: AppointmentProvider;
}) {
  const Heading = embedded ? "h2" : "h1";
  return (
    <section
      className={`session-types-page${embedded ? " schedule-tab-content" : ""}${startPrivate ? " session-types-create" : ""}`}
    >
      {startPrivate && (
        <header className="private-session-heading">
          <Heading>Create an appointment</Heading>
        </header>
      )}
      <SessionActorBoundary>
        {(identity) => (
          <Catalog
            key={identity}
            startPrivate={startPrivate}
            embedded={embedded}
            provider={provider}
          />
        )}
      </SessionActorBoundary>
    </section>
  );
}

function AppointmentDetails({
  draft,
  locked,
  onChange,
}: {
  draft: SessionType;
  locked: boolean;
  onChange: (draft: SessionType) => void;
}) {
  return (
    <div className="session-type-fields appointment-details">
      <label>
        Duration
        {draft.privateSettings?.startsAt ? (
          <input
            value={`${draft.durationMinutes} minutes`}
            readOnly
            aria-describedby="dated-duration-help"
          />
        ) : (
          <select
            disabled={locked}
            value={draft.durationMinutes}
            onChange={(event) => {
              const durationMinutes = SESSION_DURATIONS.find(
                (minutes) => minutes === Number(event.target.value),
              );
              if (durationMinutes) onChange({ ...draft, durationMinutes });
            }}
          >
            {SESSION_DURATIONS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} minutes
              </option>
            ))}
          </select>
        )}
        {draft.privateSettings?.startsAt && (
          <small id="dated-duration-help">Change this in Date and time.</small>
        )}
      </label>
      <label>
        Type
        <input value="Personal Training" readOnly />
      </label>
    </div>
  );
}

function PrivateSessionEditor({
  draft,
  provider,
  locations,
  settingsEnabled,
  locked,
  busy,
  retry,
  rail,
  onChange,
  onSave,
}: {
  draft: SessionType;
  provider: AppointmentProvider;
  locations: readonly { id: string; name: string }[];
  settingsEnabled: boolean;
  locked: boolean;
  busy: boolean;
  retry?: () => void;
  rail: ReturnType<typeof useActivityPhotoRail>;
  onChange: (draft: SessionType) => void;
  onSave: () => void;
}) {
  const [view, setView] = useState<SessionCreationView>("edit");
  const editorId = useId();
  const previewId = useId();
  const venue = locations.find(({ id }) => id === draft.defaultLocationId);
  const settings = draft.privateSettings ?? DEFAULT_PRIVATE_SESSION_SETTINGS;
  return (
    <form
      className="session-type-editor session-creation-layout session-creation-focused private-session-editor"
      data-mobile-view={view}
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <SessionCreationViewSwitch
        view={view}
        editorId={editorId}
        previewId={previewId}
        onChange={setView}
        previewDisabled={busy}
      />
      <div id={editorId} className="session-creation-main">
        <SessionCreationControls
          format="private"
          locked={locked}
          hasChanges={
            !!(
              draft.name ||
              draft.description ||
              draft.defaultLocationId ||
              draft.durationMinutes !== 60 ||
              draft.color !== "#2563eb" ||
              !draft.bookable ||
              draft.privateSettings
            )
          }
        />
        <fieldset className="private-session-fields" disabled={locked}>
          <label className="session-creation-title">
            <span className="sr-only">Name</span>
            <input
              required
              maxLength={80}
              placeholder="Enter appointment name"
              value={draft.name}
              onChange={(event) =>
                onChange({ ...draft, name: event.target.value })
              }
            />
          </label>
          <SessionCreationDisclosure
            title="Description"
            summary={
              draft.description.trim() || "Add an appointment description"
            }
            icon={AlignLeft}
            compact
          >
            <label>
              Description
              <textarea
                rows={3}
                maxLength={1000}
                value={draft.description}
                onChange={(event) =>
                  onChange({ ...draft, description: event.target.value })
                }
              />
            </label>
            {!locked && (
              <SessionDescriptionTools
                format="private"
                name={draft.name}
                description={draft.description}
                onUse={(value) => onChange({ ...draft, description: value })}
              />
            )}
          </SessionCreationDisclosure>
          <AppointmentDetails
            draft={draft}
            locked={locked}
            onChange={onChange}
          />
          <label className="private-session-venue">
            <MapPin size={18} aria-hidden="true" />
            <span>Default venue</span>
            <select
              aria-label="Default venue"
              value={draft.defaultLocationId ?? ""}
              onChange={(event) =>
                onChange({
                  ...draft,
                  defaultLocationId: event.target.value || null,
                })
              }
            >
              <option value="" disabled={settings.startsAt !== null}>
                Choose when scheduling
              </option>
              {locations.map((location) => (
                <option value={location.id} key={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </label>
          <PrivateSessionSections
            draft={draft}
            provider={provider}
            locations={locations}
            settingsEnabled={settingsEnabled}
            locked={locked}
            creating
            onChange={onChange}
          />
        </fieldset>
        <footer
          className="session-creation-submit session-type-toolbar"
          aria-label="Appointment actions"
        >
          {retry ? (
            <button type="button" className="button secondary" onClick={retry}>
              Retry the same save
            </button>
          ) : locked ? (
            <button disabled type="button" className="button secondary">
              Discard changes
            </button>
          ) : (
            <a className="button secondary" href={sessionTypesHref}>
              Discard changes
            </a>
          )}
          <button disabled={locked} type="submit" className="button dark">
            Save appointment
          </button>
        </footer>
      </div>
      <SessionCreationPreview
        id={previewId}
        kind="Appointment"
        fallbackCover={DEFAULT_APPOINTMENT_COVER}
        cover={rail.cover ?? undefined}
        coverAction={<ActivityCoverControl rail={rail} disabled={locked} />}
        photoControls={<ActivityGalleryControls rail={rail} disabled={locked} />}
        title={draft.name}
        description={draft.description}
        venue={venue?.name}
        timing={privateSessionTimingLabel(draft)}
        price={privateSessionPriceLabel(settings)}
        booking={
          draft.bookable
            ? settings.startsAt
              ? "Clients request the listed time slot."
              : "Clients request a time during your working hours."
            : "This session is closed to new requests."
        }
      />
    </form>
  );
}
function SavedAppointmentPhotos({ draft, locked }: { draft: SessionType; locked: boolean }) {
  const rail = useActivityPhotoRail({ eventId: draft.id, appointment: "owned" }, true);
  return (
    <SessionCreationPreview
      kind="Appointment"
      title={draft.name}
      description={draft.description}
      fallbackCover={DEFAULT_APPOINTMENT_COVER}
      cover={rail.cover ?? undefined}
      coverAction={<ActivityCoverControl rail={rail} disabled={locked} />}
      photoControls={<ActivityGalleryControls rail={rail} disabled={locked} />}
    />
  );
}

function Catalog({
  startPrivate,
  embedded,
  provider,
}: {
  startPrivate: boolean;
  embedded: boolean;
  provider: AppointmentProvider;
}) {
  const [state, setState] = useState<SessionTypeResult | null>(null);
  const [draft, setDraft] = useState<SessionType | null>(null);
  const [review, setReview] = useState<SessionType | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<SessionTypeCommand | null>(null);
  const [savedPrivateId, setSavedPrivateId] = useState<string | null>(null);
  const [publishedListing, setPublishedListing] =
    useState<PublishedListing | null>(null);
  const saveStatus = useRef<HTMLParagraphElement>(null);
  const mounted = useRef(true);
  const loadVersion = useRef(0);
  const openInitialDraft = useRef(startPrivate);
  const [needsReload, setNeedsReload] = useState(false);
  const load = async () => {
    const version = ++loadVersion.current;
    setBusy(true);
    try {
      const response = await fetch("/api/coach/session-types", {
        cache: "no-store",
      });
      const result = (await response.json()) as SessionTypeResult;
      if (mounted.current && version === loadVersion.current) {
        setState(result);
        if (result.status === "ready" && openInitialDraft.current) {
          openInitialDraft.current = false;
          setDraft(emptyType());
        } else {
          setDraft(null);
        }
        setReview(null);
        setPending(null);
        setNeedsReload(result.status !== "ready");
        setMessage(
          result.status === "ready"
            ? ""
            : result.status === "unavailable"
              ? "Session types could not be loaded. Try again."
              : (errors[result.status as keyof typeof errors] ?? ""),
        );
      }
    } catch {
      if (mounted.current && version === loadVersion.current) {
        setNeedsReload(true);
        setMessage("Session types could not be loaded. Try again.");
      }
    } finally {
      if (mounted.current && version === loadVersion.current) setBusy(false);
    }
  };
  useRefreshOnReturn(
    () => void load(),
    !startPrivate &&
      !!state &&
      "types" in state &&
      !busy &&
      !draft &&
      !review &&
      !pending,
  );
  useAssistantCommit(
    () => void load(),
    !startPrivate &&
      !!state &&
      "types" in state &&
      !busy &&
      !draft &&
      !review &&
      !pending,
  );
  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(load);
    return () => {
      mounted.current = false;
    };
  }, []);
  async function mutate(
    command: SessionTypeCommand,
    options?: { staging?: boolean; publication?: boolean; cover?: CoachBannerImage },
  ) {
    setBusy(true);
    setMessage("");
    if (!options) setPending(command);
    try {
      const endpoint = options?.publication
        ? "/api/coach/session-types?publication=1"
        : "/api/coach/session-types";
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      const result = (await r.json()) as SessionTypeResult;
      if (!mounted.current) return;
      if (options?.staging && result.status === "saved") {
        setState(result);
        return result;
      }
      if (result.status === "saved") {
        if (startPrivate && command.action === "save" && command.id) {
          setSavedPrivateId(command.id);
        }
        const published =
          result.publishedListingHref &&
          result.types.find((type) => type.id === command.id);
        if (published && result.publishedListingHref) {
          setPublishedListing({
            kind: "appointment",
            name: published.name,
            timing: privateSessionTimingLabel(published),
            price: privateSessionPriceLabel(
              published.privateSettings ?? DEFAULT_PRIVATE_SESSION_SETTINGS,
            ),
            href: result.publishedListingHref,
            cover: options?.cover,
          });
        }
        setNeedsReload(false);
        setState(result);
        setDraft(null);
        setReview(null);
        setPending(null);
        setMessage("Saved.");
      } else {
        setNeedsReload(
          ["conflict", "forbidden", "not-found", "signed-out"].includes(
            result.status,
          ),
        );
        setMessage(
          errors[result.status as keyof typeof errors] ?? errors.unavailable,
        );
        if (result.status !== "unavailable") setPending(null);
      }
      return result;
    } catch {
      if (mounted.current) setMessage(errors.unavailable);
      return { status: "unavailable" as const };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  const photoTarget: EventPhotoTarget = {
    eventId: draft?.id ?? "",
    appointment: "owned",
  };
  const rail = useActivityPhotoRail(photoTarget, false);
  const photos = useActivityPhotoSave(
    rail,
    async ({ command }: AppointmentPhotoSave) => {
      const result = await mutate({ ...command, bookable: false }, { staging: true });
      const saved = result?.status === "saved" && result.types.find(
        (type) => type.id === command.id && type.format === "private" && !type.bookable && !type.archived && type.revision === 1,
      );
      if (saved) return { revision: saved.revision };
      if (result?.status === "saved") setMessage(errors.conflict);
      return { retry: result?.status === "unavailable" };
    },
    async ({ command, publicationId }, revision) => {
      if (command.bookable) {
        const media = await requestEventPhotoSnapshot(photoTarget);
        const cover = media.status === "ready"
          ? media.media.photos.find(({ slot }) => slot === 0)?.image ?? undefined : undefined;
        const result = await mutate(
          { ...command, commandId: publicationId, expectedRevision: revision },
          { publication: true, cover },
        );
        return result?.status === "saved";
      } else {
        setSavedPrivateId(command.id);
        setDraft(null);
        setMessage("Saved.");
      }
    },
  );

  const types =
    state && "types" in state
      ? state.types.filter((type) => type.format === "private")
      : [];
  const privateCreation =
    startPrivate && draft?.revision === -1 && draft.format === "private";
  const pendingPrivateSave =
    draft?.format === "private" &&
    pending?.action === "save" &&
    pending.id === draft.id
      ? pending
      : null;
  const editingLocked =
    busy || photos.busy || photos.retrying || rail.working ||
    (draft?.format === "private" && (!!pendingPrivateSave || needsReload));
  const locations =
    state && "locations" in state ? (state.locations ?? []) : [];
  const settingsEnabled = !!(
    state &&
    "types" in state &&
    state.privateSettingsEnabled
  );
  const savedPrivate = savedPrivateId
    ? types.find((type) => type.id === savedPrivateId)
    : undefined;
  function saveCommand(current: SessionType): SaveCommand {
    return {
      commandId: crypto.randomUUID(),
      action: "save",
      id: current.id,
      expectedRevision: current.revision,
      format: current.format,
      name: current.name,
      description: current.description,
      color: current.color,
      durationMinutes: current.durationMinutes,
      defaultLocationId: current.defaultLocationId,
      bookable: current.bookable,
      ...(current.privateSettings ? { privateSettings: current.privateSettings } : {}),
    };
  }
  function savePhotoDraft(current: SessionType) {
    return photos.submit(() => ({
      command: saveCommand(current),
      publicationId: crypto.randomUUID(),
    }));
  }
  function saveDraft() {
    if (!draft || editingLocked) return;
    if (privateCreation && savePhotoDraft(draft)) return;
    void mutate(saveCommand(draft));
  }
  const Heading = embedded ? "h2" : "h1";
  return (
    <>
      {!startPrivate && (
        <header className="appointment-types-heading">
          <Heading>Appointment types</Heading>
          <AppointmentCreateMenu hasDraft={Boolean(draft || pending)} />
        </header>
      )}
      <p ref={saveStatus} tabIndex={-1} role="status" aria-live="polite">
        {photos.busy
          ? "Saving appointment and photos…"
          : busy
          ? "Working…"
          : message || (!state ? "Loading your session types…" : "")}
      </p>
      {publishedListing && (
        <ListingPublishedDialog
          listing={publishedListing}
          onClose={() => {
            setPublishedListing(null);
            requestAnimationFrame(() => saveStatus.current?.focus());
          }}
        />
      )}
      {startPrivate && savedPrivateId && (
        <section
          className="private-session-saved"
          aria-label="Saved appointment"
        >
          <h2>{savedPrivate?.name ?? "Appointment saved"}</h2>
          {savedPrivate?.privateSettings?.startsAt ? (
            <p>{privateSessionTimingLabel(savedPrivate)}</p>
          ) : (
            <>
              <p>Manage the times clients can request in your working hours.</p>
              <Link className="button dark" href={COACH_AVAILABILITY_HREF}>
                Manage working hours
              </Link>
            </>
          )}
        </section>
      )}
      {needsReload && !pending && (
        <button
          className="button secondary"
          disabled={busy}
          onClick={() => {
            if (
              draft &&
              !confirm(
                "Discard your unsaved changes and load the latest version?",
              )
            )
              return;
            if (startPrivate) openInitialDraft.current = true;
            void load();
          }}
        >
          {draft ? "Load latest changes" : "Try again"}
        </button>
      )}
      {pending && !busy && !privateCreation && (
        <button
          className="button secondary"
          onClick={() => void mutate(pending!)}
        >
          Retry the same save
        </button>
      )}
      {photos.retrying && !photos.busy && (
        <p role="alert">
          {photos.message || rail.message}{" "}
          {photos.draftSaved && <Link href={sessionTypesHref}>Open appointment types</Link>}
        </p>
      )}
      {draft && privateCreation && (
        <PrivateSessionEditor
          draft={draft}
          provider={provider}
          locations={locations}
          settingsEnabled={settingsEnabled}
          locked={editingLocked}
          busy={busy || photos.busy}
          retry={
            photos.retrying && !photos.busy
              ? () => savePhotoDraft(draft)
              : pending && !busy ? () => void mutate(pending) : undefined
          }
          rail={rail}
          onChange={setDraft}
          onSave={saveDraft}
        />
      )}
      {draft && !privateCreation && (
        <form
          className="session-type-editor"
          onSubmit={(e) => {
            e.preventDefault();
            saveDraft();
          }}
        >
          <div>
            <h2>
              {draft.revision < 0 ? "New session type" : `Edit ${draft.name}`}
            </h2>
            <label>
              Name
              <input
                required
                maxLength={80}
                value={draft.name}
                disabled={editingLocked}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <div className="session-type-fields">
              <label>
                Format
                <select
                  disabled={editingLocked || draft.revision >= 0}
                  aria-label="Format"
                  value={draft.format}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      format: e.target.value as SessionType["format"],
                    })
                  }
                >
                  <option value="private">Appointment</option>
                  {draft.format === "group" && (
                    <option value="group">Group</option>
                  )}
                </select>
              </label>
              {draft.format === "group" && (
                <>
                  <label>
                    Duration
                    <select
                      disabled={editingLocked}
                      aria-label="Duration"
                      value={draft.durationMinutes}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          durationMinutes: Number(
                            e.target.value,
                          ) as SessionType["durationMinutes"],
                        })
                      }
                    >
                      {SESSION_DURATIONS.map((n) => (
                        <option key={n} value={n}>
                          {n} minutes
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Calendar color
                    <input
                      type="color"
                      disabled={editingLocked}
                      value={draft.color}
                      onChange={(e) =>
                        setDraft({ ...draft, color: e.target.value })
                      }
                    />
                  </label>
                </>
              )}
            </div>
            <label>
              Description
              <textarea
                rows={3}
                maxLength={1000}
                disabled={editingLocked}
                value={draft.description}
                onChange={(e) =>
                  setDraft({ ...draft, description: e.target.value })
                }
              />
            </label>
            {draft.format === "private" && (
              <AppointmentDetails
                draft={draft}
                locked={editingLocked}
                onChange={setDraft}
              />
            )}
            <label>
              Default venue
              <select
                disabled={editingLocked}
                aria-label="Default venue"
                value={draft.defaultLocationId ?? ""}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    defaultLocationId: e.target.value || null,
                  })
                }
              >
                <option
                  value=""
                  disabled={Boolean(draft.privateSettings?.startsAt)}
                >
                  Choose when scheduling
                </option>
                {state &&
                  "types" in state &&
                  state.locations?.map((l) => (
                    <option value={l.id} key={l.id}>
                      {l.name}
                    </option>
                  ))}
              </select>
            </label>
            {draft.format === "group" ? (
              <label className="session-type-check">
                <input
                  type="checkbox"
                  disabled={editingLocked}
                  checked={draft.bookable}
                  onChange={(e) =>
                    setDraft({ ...draft, bookable: e.target.checked })
                  }
                />
                Allow new group registrations
              </label>
            ) : (
              <PrivateSessionSections
                draft={draft}
                provider={provider}
                locations={locations}
                settingsEnabled={settingsEnabled}
                locked={editingLocked}
                onChange={setDraft}
              />
            )}
            {draft.format === "private" && draft.revision >= 0 && (
              <SavedAppointmentPhotos key={draft.id} draft={draft} locked={editingLocked} />
            )}
            <p>
              Changes close pending requests for the previous version. Confirmed
              sessions keep their reviewed details.
            </p>
            <div className="session-type-toolbar">
              {pendingPrivateSave && !busy && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void mutate(pendingPrivateSave)}
                >
                  Retry the same save
                </button>
              )}
              <button disabled={editingLocked} className="button dark">
                Save type
              </button>
              <button
                disabled={editingLocked}
                type="button"
                className="button secondary"
                onClick={() => setDraft(null)}
              >
                Discard changes
              </button>
            </div>
          </div>
        </form>
      )}
      {review && (
        <section
          className="session-type-editor"
          aria-label="Remove session type"
        >
          <h2>Remove {review.name}?</h2>
          <p>
            Athletes won’t be able to book this type. Already scheduled sessions
            and their history stay available. You can restore the type later.
          </p>
          <div className="session-type-toolbar">
            <button
              className="button dark"
              disabled={busy}
              onClick={() =>
                void mutate({
                  commandId: crypto.randomUUID(),
                  action: "archive",
                  id: review.id,
                  expectedRevision: review.revision,
                })
              }
            >
              Remove type
            </button>
            <button
              disabled={busy}
              className="button secondary"
              onClick={() => setReview(null)}
            >
              Keep type
            </button>
          </div>
        </section>
      )}
      {!startPrivate && state && "types" in state && types.length === 0 && (
        <p>No appointment types yet. Create a type to start booking clients.</p>
      )}
      {!startPrivate && (
        <div className="session-type-list">
          {types.map((t) => (
            <article key={t.id} className="session-type-card">
              <span
                aria-hidden="true"
                className="session-type-color"
                style={{ background: t.color }}
              />
              <div>
                <h2>{t.name}</h2>
                <p>
                  {privateSessionTimingLabel(t)} ·{" "}
                  {privateSessionPriceLabel(
                    t.privateSettings ?? DEFAULT_PRIVATE_SESSION_SETTINGS,
                  )}{" "}
                  ·{" "}
                  {t.archived
                    ? "Removed"
                    : t.bookable
                      ? "Available for requests"
                      : "Not offered publicly"}
                </p>
                {t.description && <p>{t.description}</p>}
              </div>
              <div className="session-type-toolbar">
                {t.archived ? (
                  <button
                    className="button secondary"
                    disabled={busy || !!pendingPrivateSave}
                    onClick={() =>
                      void mutate({
                        commandId: crypto.randomUUID(),
                        action: "restore",
                        id: t.id,
                        expectedRevision: t.revision,
                      })
                    }
                  >
                    Restore
                  </button>
                ) : (
                  <>
                    {!busy && !pendingPrivateSave && (
                      <Link
                        className="button secondary"
                        href={`/coach/bookings/new?typeId=${encodeURIComponent(t.id)}`}
                        onClick={(event) => {
                          if (draft && !confirm("Discard unsaved changes?"))
                            event.preventDefault();
                        }}
                      >
                        Book a client
                      </Link>
                    )}
                    <button
                      className="button secondary"
                      disabled={busy || !!pendingPrivateSave}
                      onClick={() => {
                        if (!draft || confirm("Discard unsaved changes?")) {
                          setDraft({ ...t });
                          setReview(null);
                        }
                      }}
                    >
                      Edit
                    </button>
                    <button
                      className="button secondary"
                      disabled={busy || !!pendingPrivateSave}
                      onClick={() => {
                        setReview(t);
                        setDraft(null);
                      }}
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
