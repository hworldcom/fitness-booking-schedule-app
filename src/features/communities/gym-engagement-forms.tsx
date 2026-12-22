"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import type { GymEngagementState } from "@/app/gym-workspace/engagement-actions";

type Action = (
  state: GymEngagementState,
  form: FormData,
) => Promise<GymEngagementState>;

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button className="gym-action" type="submit" disabled={pending}>
      {pending ? "Saving…" : label}
    </button>
  );
}

export function GymEngagementForm({
  save,
  label,
  message = false,
}: {
  save: Action;
  label: string;
  message?: boolean;
}) {
  const [state, action] = useActionState(save, { error: null });
  return (
    <form
      action={action}
      className={message ? "gym-message-composer" : "gym-community-command"}
    >
      {message && (
        <label className="coach-field">
          Message
          <textarea name="message" required maxLength={4000} rows={4} />
        </label>
      )}
      <Submit label={label} />
      {state.error && (
        <p role="alert" className="gym-form-error">
          {state.error}
        </p>
      )}
    </form>
  );
}
