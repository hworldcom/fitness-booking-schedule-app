"use client";

import { ChevronRight, type LucideIcon } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Modal } from "@/components/ui";
import { SessionCreationDisclosure } from "@/features/session-types/session-creation-layout";
import type { DraftValues } from "@/events/owner-form";
import "@/features/session-types/private-session-sections.css";

export function EventSettingsSection({
  title,
  eyebrow = "Event",
  summary,
  icon: Icon,
  interactive,
  values,
  inlineFields,
  children,
  onSave,
}: {
  title: string;
  eyebrow?: string;
  summary: string;
  icon: LucideIcon;
  interactive: boolean;
  values: Partial<DraftValues>;
  inlineFields?: ReactNode;
  children: ReactNode;
  onSave: (form: FormData) => string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const fields = Object.entries(values);

  function close() {
    setOpen(false);
    setError("");
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const message = onSave(new FormData(event.currentTarget));
    if (message) setError(message);
    else close();
  }

  if (!interactive) {
    return (
      <SessionCreationDisclosure
        title={title}
        summary={summary}
        icon={Icon}
        open
      >
        {inlineFields ?? children}
      </SessionCreationDisclosure>
    );
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="private-session-section"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span className="private-session-section-icon">
          <Icon size={17} aria-hidden="true" />
        </span>
        <span>
          <strong>{title}</strong>
          <small>{summary}</small>
        </span>
        <ChevronRight size={17} aria-hidden="true" />
      </button>
      {fields.map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {fields.some(([, value]) => !value) && (
        // Keep native submission blocked until the first incomplete drawer is filled.
        <input
          hidden
          required
          onInvalid={(event) => {
            event.preventDefault();
            const input = event.currentTarget;
            if (
              input.form?.querySelector(
                "input:invalid, select:invalid, textarea:invalid",
              ) !== input
            )
              return;
            trigger.current?.focus();
            setOpen(true);
          }}
        />
      )}
      {open &&
        createPortal(
          <Modal
            title={title}
            eyebrow={eyebrow}
            className="private-session-drawer"
            onClose={close}
          >
            <form
              className="private-session-drawer-form"
              onSubmit={save}
              onChange={(event) => event.stopPropagation()}
            >
              {children}
              {error && <p role="alert">{error}</p>}
              <div className="private-session-drawer-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={close}
                >
                  Cancel
                </button>
                <button type="submit" className="button dark">
                  Save
                </button>
              </div>
            </form>
          </Modal>,
          document.body,
        )}
    </>
  );
}
