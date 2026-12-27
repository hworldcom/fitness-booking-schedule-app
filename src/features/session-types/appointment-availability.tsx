"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  changeAvailabilityEditorAction,
  loadAvailabilityEditorAction,
} from "@/app/coach/availability-actions";
import type { AvailabilityLoadResult } from "@/availability/contracts";
import { Modal } from "@/components/ui";
import { berlinAvailabilityDate } from "@/domain/effective-availability";
import { availabilityMonth } from "@/features/coaches/availability-editor-model";
import type { SavedAvailability } from "@/features/coaches/availability-editor";
import { AvailabilityWorkspaceEditor } from "@/features/coaches/availability-workspace-editor";

const availabilityActions = {
  load: loadAvailabilityEditorAction,
  change: changeAvailabilityEditorAction,
};

export function AppointmentAvailability({
  scope,
  onClose,
  onSaved,
}: {
  scope: string;
  onClose: () => void;
  onSaved: (result: SavedAvailability) => void;
}) {
  const [date] = useState(() => berlinAvailabilityDate(new Date()));
  const [result, setResult] = useState<AvailabilityLoadResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const editing = useRef<"clean" | "dirty" | "busy">("clean");
  const [closeBlocked, setCloseBlocked] = useState(false);
  const onEditingChange = useCallback((state: typeof editing.current) => {
    editing.current = state;
    if (state !== "busy") setCloseBlocked(false);
  }, []);

  useEffect(() => {
    let active = true;
    const { from, through } = availabilityMonth(date);
    loadAvailabilityEditorAction(from, through, scope)
      .then((response) => {
        if (active) setResult(response);
      })
      .catch(() => {
        if (active)
          setResult({
            status: "unavailable",
            message: "We couldn’t load your availability. Try again.",
          });
      });
    return () => {
      active = false;
    };
  }, [scope, date, attempt]);

  function close() {
    if (editing.current === "busy") {
      setCloseBlocked(true);
      return;
    }
    if (
      editing.current === "dirty" &&
      !window.confirm("Close availability and discard your unsaved changes?")
    )
      return;
    onClose();
  }

  return (
    <Modal
      title="Availability"
      eyebrow="Appointment"
      className="private-session-drawer appointment-availability-drawer"
      onClose={close}
    >
      {closeBlocked && (
        <p role="status">Wait for the availability update before closing.</p>
      )}
      {!result ? (
        <p role="status">Loading availability…</p>
      ) : result.status === "ready" ? (
        <AvailabilityWorkspaceEditor
          initial={result.data}
          initialDate={date}
          embedded
          onEditingChange={onEditingChange}
          onSaved={onSaved}
          actions={availabilityActions}
        />
      ) : (
        <>
          <p role="alert">{result.message}</p>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setResult(null);
              setAttempt((previous) => previous + 1);
            }}
          >
            Try again
          </button>
        </>
      )}
    </Modal>
  );
}
