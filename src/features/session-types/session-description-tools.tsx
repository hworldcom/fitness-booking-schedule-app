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
  const [tone, setTone] = useState<SessionDescriptionInput["tone"]>("friendly");
  const [length, setLength] =
    useState<SessionDescriptionInput["length"]>("standard");
  const [notes, setNotes] = useState("");
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const [undo, setUndo] = useState<{ before: string; applied: string } | null>(
    null,
  );

  useEffect(() => () => request.current?.abort(), [format, name, description]);

  function close() {
    request.current?.abort();
    request.current = null;
    setWorking(false);
    modal.current?.close();
  }

  async function generate() {
    if (request.current || !(name.trim() || description.trim() || notes.trim()))
      return;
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
        <div className="session-description-dialog-fields">
          <label>
            Tone
            <select
              value={tone}
              disabled={working}
              onChange={(event) => {
                setTone(event.target.value as SessionDescriptionInput["tone"]);
                setDraft("");
              }}
            >
              {sessionDescriptionTones.map((option) => (
                <option key={option} value={option}>
                  {option.charAt(0).toUpperCase() + option.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Length
            <select
              value={length}
              disabled={working}
              onChange={(event) => {
                setLength(
                  event.target.value as SessionDescriptionInput["length"],
                );
                setDraft("");
              }}
            >
              {sessionDescriptionLengths.map((option) => (
                <option key={option} value={option}>
                  {option.charAt(0).toUpperCase() + option.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Notes for the draft
            <textarea
              value={notes}
              disabled={working}
              maxLength={bookingSiteDescriptionNotesLimit}
              rows={3}
              onChange={(event) => {
                setNotes(event.target.value);
                setDraft("");
              }}
              placeholder="Optional. What will athletes do, and what should they bring?"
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
          <div className="session-description-tools">
            <button
              type="button"
              className="button secondary"
              disabled={
                working || !(name.trim() || description.trim() || notes.trim())
              }
              onClick={() => void generate()}
            >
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
