"use client";

import { useRef, useState, type FormEvent } from "react";
import { Send } from "lucide-react";
import { gymMessageAction } from "@/app/gym-workspace/engagement-actions";
import { validMessageBody } from "@/domain/private-messages";
import type { GymChatTarget } from "@/domain/gym-chat";

export function GymChatComposer({
  target,
  scope,
  name,
}: {
  target: GymChatTarget;
  scope: string;
  name: string;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const pending = useRef<{ body: string; id: string } | null>(null);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !validMessageBody(body)) return;
    const text = body.trim();
    const attempt =
      pending.current?.body === text
        ? pending.current
        : { body: text, id: crypto.randomUUID() };
    pending.current = attempt;
    inFlight.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    const form = new FormData();
    form.set("message", text);
    try {
      const result = await gymMessageAction(
        {
          id: target.gymId,
          member: target.memberId,
          request: attempt.id,
          scope,
        },
        { error: null },
        form,
      );
      if (result.saved) {
        pending.current = null;
        setBody("");
        setNotice("Message sent.");
      } else {
        setError(
          result.error ?? "Your message couldn’t be confirmed. Try again.",
        );
      }
    } catch {
      setError("Your message couldn’t be confirmed. Try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="mailbox-composer" onSubmit={(event) => void send(event)}>
      <label htmlFor="gym-chat-message">Message to {name}</label>
      <textarea
        id="gym-chat-message"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        readOnly={busy}
        rows={3}
        maxLength={4000}
      />
      {error && (
        <p className="mailbox-error" role="alert">
          {error}
        </p>
      )}
      <p role="status">{notice}</p>
      <div className="mailbox-composer-footer">
        <button
          className="button primary"
          disabled={busy || !validMessageBody(body)}
        >
          <Send size={17} aria-hidden="true" />
          {busy ? "Sending…" : "Send message"}
        </button>
      </div>
    </form>
  );
}
