import { Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  bookingSiteDescriptionLimit,
  bookingSiteDescriptionNotesLimit,
  type BookingSiteDescriptionError,
  type BookingSiteDescriptionResult,
} from "@/domain/booking-site-description";

const messages: Record<BookingSiteDescriptionError, string> = {
  invalid: "Add a description or a note and try again.",
  denied:
    "AI drafting is unavailable for this account. You can keep editing here.",
  budget:
    "The monthly AI budget has been reached. You can still edit your description.",
  limit: "AI drafting is busy. Try again in a moment or keep editing here.",
  conflict:
    "That draft was already requested. Start a new draft when you’re ready.",
  disabled:
    "AI drafting is disabled on this preview. You can keep editing here.",
  unavailable:
    "We couldn’t generate a draft right now. You can keep editing here.",
};

export function BookingSiteDescriptionEditor({
  name,
  description,
  onChange,
  host = "coach",
}: {
  name: string;
  description: string;
  onChange: (description: string) => void;
  host?: "coach" | "gym";
}) {
  const fieldId = useId();
  const descriptionField = useRef<HTMLTextAreaElement>(null);
  const draftButton = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  const [notes, setNotes] = useState("");
  const [working, setWorking] = useState(false);
  const [previousDescription, setPreviousDescription] = useState<string | null>(
    null,
  );
  const [error, setError] = useState<BookingSiteDescriptionError | null>(null);
  const canDraft = Boolean(description.trim() || notes.trim());

  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );

  function clearRequest() {
    request.current?.abort();
    request.current = null;
    setWorking(false);
    setError(null);
  }

  async function draft() {
    if (!canDraft || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setWorking(true);
    setError(null);
    try {
      const response = await fetch(
        host === "gym"
          ? "/api/gym/description"
          : "/api/coach/booking-site-import/description",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            name,
            description,
            notes,
          }),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(38000),
          ]),
        },
      );
      const result =
        (await response.json()) as BookingSiteDescriptionResult | null;
      const field = descriptionField.current;
      if (request.current !== controller || !field) return;
      if (
        response.ok &&
        result?.status === "ready" &&
        typeof result.description === "string" &&
        result.description.trim() &&
        result.description.length <= bookingSiteDescriptionLimit
      ) {
        setPreviousDescription(description);
        onChange(result.description.trim());
        if (document.activeElement === draftButton.current) field.focus();
      } else {
        setError(
          result &&
            result.status !== "ready" &&
            Object.hasOwn(messages, result.status)
            ? result.status
            : "unavailable",
        );
      }
    } catch {
      if (request.current === controller) setError("unavailable");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setWorking(false);
      }
    }
  }

  return (
    <>
      <label className="coach-field">
        <span id={`${fieldId}-description-label`}>Description</span>
        <textarea
          ref={descriptionField}
          name={host === "gym" ? "description" : undefined}
          required={host === "gym"}
          minLength={host === "gym" ? 40 : undefined}
          aria-labelledby={`${fieldId}-description-label`}
          value={description}
          rows={7}
          maxLength={bookingSiteDescriptionLimit}
          onChange={(event) => {
            clearRequest();
            setPreviousDescription(null);
            onChange(event.target.value);
          }}
        />
        <small className="booking-site-description-length">
          {description.length} / 1,200
        </small>
      </label>
      {previousDescription !== null && !working && (
        <div className="booking-site-ai-actions">
          {!error && <p role="status">AI draft added to your description.</p>}
          <button
            type="button"
            className="booking-site-setup-text-action"
            onClick={() => {
              onChange(previousDescription);
              setPreviousDescription(null);
              setError(null);
              descriptionField.current?.focus();
            }}
          >
            Undo AI draft
          </button>
        </div>
      )}
      <div className="booking-site-ai-draft">
        <label className="coach-field">
          <span id={`${fieldId}-notes-label`}>
            Notes for AI <small>(optional)</small>
          </span>
          <textarea
            aria-labelledby={`${fieldId}-notes-label`}
            aria-describedby={`${fieldId}-notes-help`}
            value={notes}
            rows={2}
            maxLength={bookingSiteDescriptionNotesLimit}
            placeholder={
              host === "gym"
                ? "For example, the training you offer or what a first visit is like"
                : "For example, who you coach or what a first session is like"
            }
            onChange={(event) => {
              clearRequest();
              setNotes(event.target.value);
            }}
          />
          <small id={`${fieldId}-notes-help`}>
            OpenAI uses your public name, the description above and these notes.
            Include only details you want on your public page.
          </small>
        </label>
        <div className="booking-site-ai-actions">
          <button
            ref={draftButton}
            type="button"
            className="button secondary"
            onClick={() => void draft()}
            disabled={!canDraft}
            aria-disabled={working || undefined}
          >
            <Sparkles size={16} aria-hidden="true" /> Draft with AI
          </button>
          {working && <p role="status">Drafting your description…</p>}
        </div>
        {error && (
          <div className="booking-site-ai-error">
            <p role="alert">{messages[error]}</p>
            {host === "coach" &&
              error === "disabled" &&
              window.location.origin === "http://localhost:3100" && (
                <a
                  href="http://localhost:3217/profile/coach?setup=import"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open AI-enabled local preview
                </a>
              )}
          </div>
        )}
      </div>
    </>
  );
}
