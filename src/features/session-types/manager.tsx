"use client";
import Link from "next/link";
import { AlignLeft, Clock3, MapPin } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { SessionActorBoundary } from "./actor-boundary";
import {
  SessionCreationControls,
  SessionCreationDisclosure,
  SessionCreationPreview,
  SessionCreationViewSwitch,
  type SessionCreationView,
} from "./session-creation-layout";
import { SessionDescriptionTools } from "./session-description-tools";
import { useRefreshOnReturn } from "@/components/use-refresh-on-return";
import { useAssistantCommit } from "@/components/use-assistant-commit";
import { COACH_CALENDAR_HREF } from "@/domain/coach-workspace";

import {
  SESSION_DURATIONS,
  type SessionType,
  type SessionTypeCommand,
  type SessionTypeResult,
} from "@/domain/session-types";
import "./session-types.css";

const sessionTypesHref = "/coach/session-types";
const errors = {
  invalid: "Review the name, duration and venue, then try again.",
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
}: {
  embedded?: boolean;
  startPrivate?: boolean;
}) {
  const Heading = embedded ? "h2" : "h1";
  return (
    <section
      className={`session-types-page${embedded ? " schedule-tab-content" : ""}${startPrivate ? " session-types-create" : ""}`}
    >
      <header className={startPrivate ? "private-session-heading" : undefined}>
        {!embedded && !startPrivate && (
          <Link href={COACH_CALENDAR_HREF}>← Schedule</Link>
        )}
        <Heading>
          {startPrivate ? "Create a private session" : "Session types"}
        </Heading>
        {!startPrivate && (
          <p>
            Create private offerings athletes can choose when requesting a
            session.
          </p>
        )}
      </header>
      <SessionActorBoundary>
        {(identity) => <Catalog key={identity} startPrivate={startPrivate} />}
      </SessionActorBoundary>
    </section>
  );
}

function PrivateSessionEditor({
  draft,
  locations,
  locked,
  busy,
  retry,
  onChange,
  onSave,
}: {
  draft: SessionType;
  locations: readonly { id: string; name: string }[];
  locked: boolean;
  busy: boolean;
  retry?: () => void;
  onChange: (draft: SessionType) => void;
  onSave: () => void;
}) {
  const [view, setView] = useState<SessionCreationView>("edit");
  const editorId = useId();
  const previewId = useId();
  const venue = locations.find(({ id }) => id === draft.defaultLocationId);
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
              !draft.bookable
            )
          }
        />
        <fieldset className="private-session-fields" disabled={locked}>
          <label className="session-creation-title">
            <span className="sr-only">Name</span>
            <input
              required
              maxLength={80}
              placeholder="Enter session name"
              value={draft.name}
              onChange={(event) =>
                onChange({ ...draft, name: event.target.value })
              }
            />
          </label>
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
              <option value="">Choose when scheduling</option>
              {locations.map((location) => (
                <option value={location.id} key={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </label>
          <SessionCreationDisclosure
            title="Description"
            summary={draft.description.trim() || "Add a session description"}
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
          <SessionCreationDisclosure
            title="Duration & availability"
            summary={`${draft.durationMinutes} minutes · ${draft.bookable ? "Open to requests" : "Closed to requests"}`}
            icon={Clock3}
          >
            <label>
              Duration
              <select
                aria-label="Duration"
                value={draft.durationMinutes}
                onChange={(event) =>
                  onChange({
                    ...draft,
                    durationMinutes: Number(
                      event.target.value,
                    ) as SessionType["durationMinutes"],
                  })
                }
              >
                {SESSION_DURATIONS.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} minutes
                  </option>
                ))}
              </select>
            </label>
            <label className="session-type-check">
              <input
                type="checkbox"
                checked={draft.bookable}
                onChange={(event) =>
                  onChange({ ...draft, bookable: event.target.checked })
                }
              />
              Allow athletes to request this session
            </label>
            <label>
              Calendar color
              <input
                type="color"
                value={draft.color}
                onChange={(event) =>
                  onChange({ ...draft, color: event.target.value })
                }
              />
            </label>
          </SessionCreationDisclosure>
        </fieldset>
        <footer
          className="session-creation-submit session-type-toolbar"
          aria-label="Private session actions"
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
            Save session
          </button>
        </footer>
      </div>
      <SessionCreationPreview
        id={previewId}
        kind="Private session"
        title={draft.name}
        description={draft.description}
        venue={venue?.name}
        timing={`${draft.durationMinutes} minutes · One-to-one training`}
        booking={
          draft.bookable
            ? "Clients request a time during your working hours."
            : "This session is closed to new requests."
        }
      />
    </form>
  );
}
function Catalog({ startPrivate }: { startPrivate: boolean }) {
  const [state, setState] = useState<SessionTypeResult | null>(null);
  const [draft, setDraft] = useState<SessionType | null>(null);
  const [review, setReview] = useState<SessionType | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<SessionTypeCommand | null>(null);
  const [savedPrivateId, setSavedPrivateId] = useState<string | null>(null);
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
  async function mutate(command: SessionTypeCommand) {
    setBusy(true);
    setMessage("");
    setPending(command);
    try {
      const r = await fetch("/api/coach/session-types", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      const result = (await r.json()) as SessionTypeResult;
      if (!mounted.current) return;
      if (result.status === "saved") {
        if (startPrivate && command.action === "save" && command.id) {
          setSavedPrivateId(command.id);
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
    } catch {
      if (mounted.current) setMessage(errors.unavailable);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  const types = state && "types" in state ? state.types : [];
  const privateCreation =
    startPrivate && draft?.revision === -1 && draft.format === "private";
  const editingLocked = busy || (privateCreation && (!!pending || needsReload));
  const locations =
    state && "locations" in state ? (state.locations ?? []) : [];
  const savedPrivate = savedPrivateId
    ? types.find((type) => type.id === savedPrivateId)
    : undefined;
  function saveDraft() {
    if (!draft || editingLocked) return;
    void mutate({
      commandId: crypto.randomUUID(),
      action: "save",
      id: draft.id,
      expectedRevision: draft.revision,
      format: draft.format,
      name: draft.name,
      description: draft.description,
      color: draft.color,
      durationMinutes: draft.durationMinutes,
      defaultLocationId: draft.defaultLocationId,
      bookable: draft.bookable,
    });
  }
  return (
    <>
      {!startPrivate && (
        <div className="session-type-toolbar">
          <button
            className="button dark"
            disabled={busy || !state || !("types" in state)}
            onClick={() => {
              if (!draft || confirm("Discard your unsaved changes?")) {
                setDraft(emptyType());
                setReview(null);
              }
            }}
          >
            Create session type
          </button>
          {state && "types" in state && types.length === 0 && (
            <button
              className="button secondary"
              disabled={busy}
              onClick={() =>
                void mutate({
                  commandId: crypto.randomUUID(),
                  action: "defaults",
                })
              }
            >
              Add Private and Group defaults
            </button>
          )}
        </div>
      )}
      <p role="status" aria-live="polite">
        {busy
          ? "Working…"
          : message || (!state ? "Loading your session types…" : "")}
      </p>
      {startPrivate && savedPrivateId && (
        <section
          className="private-session-saved"
          aria-label="Saved private session"
        >
          <h2>{savedPrivate?.name ?? "Private session saved"}</h2>
          <p>Manage the times clients can request in your working hours.</p>
          <Link
            className="button dark"
            href="/coach?view=schedule&section=availability"
          >
            Manage working hours
          </Link>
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
      {draft && privateCreation && (
        <PrivateSessionEditor
          draft={draft}
          locations={locations}
          locked={editingLocked}
          busy={busy}
          retry={pending && !busy ? () => void mutate(pending) : undefined}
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
                  <option value="private">Private</option>
                  {draft.format === "group" && (
                    <option value="group">Group</option>
                  )}
                </select>
              </label>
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
                <option value="">Choose when scheduling</option>
                {state &&
                  "types" in state &&
                  state.locations?.map((l) => (
                    <option value={l.id} key={l.id}>
                      {l.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="session-type-check">
              <input
                type="checkbox"
                disabled={editingLocked}
                checked={draft.bookable}
                onChange={(e) =>
                  setDraft({ ...draft, bookable: e.target.checked })
                }
              />
              {draft.format === "group"
                ? "Allow new group registrations"
                : "Allow athletes to request this session"}
            </label>
            <p>
              Changes close pending requests for the previous version. Confirmed
              sessions keep their reviewed details.
            </p>
            <div className="session-type-toolbar">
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
        <p>No session types yet. Create your own or add the two defaults.</p>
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
                  {t.format === "private" ? "Private" : "Group"} ·{" "}
                  {t.durationMinutes} min ·{" "}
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
                    disabled={busy}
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
                    <button
                      className="button secondary"
                      disabled={busy}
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
                      disabled={busy}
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
