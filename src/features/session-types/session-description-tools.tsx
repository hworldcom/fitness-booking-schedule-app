"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  bookingSiteDescriptionNotesLimit,
  type BookingSiteDescriptionResult,
} from "@/domain/booking-site-description";
import {
  sessionDescriptionLengths,
  sessionDescriptionLimit,
  sessionDescriptionTones,
  type SessionDescriptionFormat,
  type SessionDescriptionInput,
} from "@/domain/session-description";

function DraftChoices<Value extends string>({
  label,
  name,
  choices,
  value,
  disabled,
  onChange,
}: {
  label: string;
  name: string;
  choices: readonly Value[];
  value: Value;
  disabled: boolean;
  onChange: (choice: Value) => void;
}) {
  return (
    <fieldset className="session-description-choices" disabled={disabled}>
      <legend>{label}</legend>
      <div>
        {choices.map((choice) => (
          <label key={choice}>
            {/* An empty form owner keeps these dialog choices out of the parent editor submission. */}
            <input
              className="sr-only"
              type="radio"
              name={name}
              form=""
              value={choice}
              checked={value === choice}
              onChange={() => onChange(choice)}
            />
            <span>{choice.charAt(0).toUpperCase() + choice.slice(1)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function SessionDescriptionTools({
  format,
  name,
  description,
  onUse,
}: {
  format: SessionDescriptionFormat;
  name: string;
  description: string;
  onUse: (value: string) => void;
}) {
  const heading = useId();
  const modal = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [tone, setTone] = useState<SessionDescriptionInput["tone"]>("casual");
  const [length, setLength] =
    useState<SessionDescriptionInput["length"]>("standard");
  const [experience, setExperience] = useState("");
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const [undo, setUndo] = useState<{ before: string; applied: string } | null>(
    null,
  );
  const notes = experience.trim();

  useEffect(() => () => request.current?.abort(), [format, name, description]);

  function close() {
    request.current?.abort();
    request.current = null;
    setWorking(false);
    modal.current?.close();
  }

  async function generate() {
    if (request.current || !notes) return;
    const controller = new AbortController();
    request.current = controller;
    setWorking(true);
    setMessage("");
    setDraft("");
    try {
      const response = await fetch("/api/coach/session-description", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          format,
          name,
          description,
          notes,
          tone,
          length,
        }),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(38000),
        ]),
      });
      const result = (await response.json()) as BookingSiteDescriptionResult;
      if (request.current !== controller || controller.signal.aborted) return;
      if (
        response.ok &&
        result.status === "ready" &&
        typeof result.description === "string" &&
        result.description.trim() &&
        result.description.length <= sessionDescriptionLimit(format)
      ) {
        setDraft(result.description);
      } else {
        setMessage(
          result.status === "disabled"
            ? "AI drafting is unavailable in this environment. You can still write your description here."
            : result.status === "budget"
              ? "The shared AI budget has been reached. You can still edit the description."
              : "A draft couldn’t be generated. Try again or keep editing manually.",
        );
      }
    } catch {
      if (request.current === controller && !controller.signal.aborted)
        setMessage(
          "A draft couldn’t be generated. Try again or keep editing manually.",
        );
    } finally {
      if (request.current === controller) {
        request.current = null;
        setWorking(false);
      }
    }
  }

  return (
    <div className="session-description-tools">
      <button
        type="button"
        className="button secondary"
        onClick={() => {
          setDraft("");
          setMessage("");
          modal.current?.showModal();
        }}
      >
        <Sparkles size={16} aria-hidden="true" /> Write with AI
      </button>
      {undo && undo.applied === description && (
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            onUse(undo.before);
            setUndo(null);
          }}
        >
          Undo AI draft
        </button>
      )}
      <dialog
        ref={modal}
        className="session-description-dialog"
        aria-labelledby={heading}
        onCancel={close}
      >
        <div className="session-description-dialog-heading">
          <h2 id={heading}>Write with AI</h2>
          <button type="button" className="button secondary" onClick={close}>
            Close
          </button>
        </div>
        <div
          className="session-description-dialog-fields"
          onChange={(event) => event.stopPropagation()}
        >
          <DraftChoices
            label="Tone"
            name={`${heading}-tone`}
            choices={sessionDescriptionTones}
            value={tone}
            disabled={working}
            onChange={(choice) => {
              setTone(choice);
              setDraft("");
            }}
          />
          <DraftChoices
            label="Length"
            name={`${heading}-length`}
            choices={sessionDescriptionLengths}
            value={length}
            disabled={working}
            onChange={(choice) => {
              setLength(choice);
              setDraft("");
            }}
          />
          <label>
            Tell us about your experience
            <textarea
              value={experience}
              disabled={working}
              maxLength={bookingSiteDescriptionNotesLimit}
              rows={4}
              onChange={(event) => {
                setExperience(event.target.value);
                setDraft("");
              }}
              placeholder={
                format === "private"
                  ? "What will you work on together? Share who the session is for and what clients can expect."
                  : "What will participants do? Share the atmosphere and anything they should bring."
              }
            />
          </label>
          {draft && (
            <section
              aria-label="Suggested description"
              className="session-description-suggestion"
            >
              <strong>Suggested description</strong>
              <p>{draft}</p>
            </section>
          )}
          {message && <p role="status">{message}</p>}
          <div className="session-description-tools session-description-dialog-actions">
            <button
              type="button"
              className={`button ${draft ? "secondary" : "dark"}`}
              disabled={working || !notes}
              onClick={() => void generate()}
            >
              <Sparkles size={16} aria-hidden="true" />
              {working
                ? "Writing draft…"
                : draft
                  ? "Draft again"
                  : "Generate draft"}
            </button>
            {draft && (
              <button
                type="button"
                className="button dark"
                onClick={() => {
                  setUndo({ before: description, applied: draft });
                  onUse(draft);
                  close();
                }}
              >
                Use draft
              </button>
            )}
          </div>
        </div>
      </dialog>
    </div>
  );
}
