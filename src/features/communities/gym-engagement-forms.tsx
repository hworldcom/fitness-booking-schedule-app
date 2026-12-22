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
}: {
  save: Action;
  label: string;
}) {
  const [state, action] = useActionState(save, { error: null });
  return (
    <form action={action} className="gym-community-command">
      <Submit label={label} />
      {state.error && (
        <p role="alert" className="gym-form-error">
          {state.error}
        </p>
      )}
    </form>
  );
}
