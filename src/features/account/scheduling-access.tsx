"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { SchedulingAccessSnapshot } from "@/account/contracts";
import { accountSectionHref } from "@/account/sections";
import { revokeSchedulingAccess } from "@/app/account/scheduling-access-actions";
import { useActor } from "@/auth/client/actor-provider";
import { useAuthSession } from "@/auth/client/session-provider";
import type {
  ConnectionCursor,
  ConnectionRole,
} from "@/domain/coach-athlete-connections";
const baseHref = accountSectionHref("scheduling-access");

function accessHref(role: ConnectionRole, cursor?: ConnectionCursor | null) {
  const query = new URLSearchParams({ role });
  if (cursor) {
    query.set("before", cursor.createdAt);
    query.set("beforeId", cursor.id);
  }
  return `${baseHref}&${query.toString()}`;
}

export function SchedulingAccess({
  access,
  role,
  cursor,
}: {
  access: SchedulingAccessSnapshot | null;
  role: ConnectionRole;
  cursor: ConnectionCursor | null;
}) {
  const { actor } = useActor();
  const { session } = useAuthSession();
  const router = useRouter();
  const owner =
    actor.status === "authorized" && session.status === "signed-in"
      ? [
          session.subject,
          actor.profile.slug,
          actor.demoRun.slug,
          actor.role,
        ].join(":")
      : null;

  return (
    <section
      id="scheduling-access"
      className="account-settings-section"
      aria-labelledby="scheduling-access-heading"
    >
      <h2 id="scheduling-access-heading" tabIndex={-1}>
        Scheduling access
      </h2>
      <p className="account-section-intro">
        Manage who has given or received permission to schedule private
        sessions.
      </p>
      <nav className="account-form-actions" aria-label="Scheduling access">
        <Link
          href={accessHref("athlete")}
          prefetch={false}
          aria-current={role === "athlete" ? "page" : undefined}
          className={`button ${role === "athlete" ? "dark" : "secondary"}`}
        >
          Coaches I’ve authorized
        </Link>
        <Link
          href={accessHref("coach")}
          prefetch={false}
          aria-current={role === "coach" ? "page" : undefined}
          className={`button ${role === "coach" ? "dark" : "secondary"}`}
        >
          Customers I can schedule
        </Link>
      </nav>
      {access && access.owner === owner ? (
        <AccessList
          key={access.scope}
          access={access}
          role={role}
          cursor={cursor}
        />
      ) : (
        <div className="account-settings-feedback">
          <p role="alert">
            We couldn’t verify your scheduling access right now.
          </p>
          <button
            type="button"
            className="account-edit-link"
            onClick={() => router.refresh()}
          >
            Try again
          </button>
        </div>
      )}
    </section>
  );
}

function AccessList({
  access,
  role,
  cursor,
}: {
  access: SchedulingAccessSnapshot;
  role: ConnectionRole;
  cursor: ConnectionCursor | null;
}) {
  const router = useRouter();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (confirmId) cancel.current?.focus();
  }, [confirmId]);

  function revoke(id: string) {
    setError("");
    startTransition(async () => {
      try {
        const status = await revokeSchedulingAccess(id, access.scope);
        if (status === "saved") {
          setConfirmId(null);
          setNotice("Scheduling access revoked.");
          requestAnimationFrame(() => noticeRef.current?.focus());
        } else if (status === "unavailable") {
          setError("We couldn’t verify the change. You can try again.");
        } else {
          setError(
            "This permission couldn’t be changed. Check your current access.",
          );
          router.refresh();
        }
      } catch {
        setError("We couldn’t verify the change. You can try again.");
      }
    });
  }

  return (
    <>
      <p
        ref={noticeRef}
        className="account-save-notice"
        tabIndex={-1}
        role="status"
      >
        {notice}
      </p>
      {access.items.length ? (
        <ul className="account-scheduling-access-list">
          {access.items.map(({ id, name, canRevoke }) => (
            <li key={id}>
              <div className="account-setting-row">
                <strong>{name}</strong>
                {canRevoke && (
                  <button
                    type="button"
                    className="account-edit-link"
                    aria-label={`Revoke scheduling access for ${name}`}
                    aria-expanded={confirmId === id}
                    disabled={confirmId !== null}
                    onClick={(event) => {
                      trigger.current = event.currentTarget;
                      setNotice("");
                      setError("");
                      setConfirmId(id);
                    }}
                  >
                    Revoke access
                  </button>
                )}
              </div>
              {confirmId === id && (
                <div className="account-settings-feedback">
                  <p>
                    Revoke scheduling access for {name}? Existing bookings stay
                    in place.
                  </p>
                  {error && <p role="alert">{error}</p>}
                  <div className="account-form-actions">
                    <button
                      ref={cancel}
                      type="button"
                      className="button secondary"
                      disabled={pending}
                      onClick={() => {
                        setConfirmId(null);
                        requestAnimationFrame(() => trigger.current?.focus());
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="button dark"
                      disabled={pending}
                      onClick={() => revoke(id)}
                    >
                      {pending ? "Revoking…" : "Revoke scheduling access"}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="account-section-intro">
          {cursor
            ? "There are no more permissions on this page."
            : role === "coach"
              ? "You have no current scheduling access for customers."
              : "You haven’t given any coaches scheduling access."}
        </p>
      )}
      {(cursor || access.nextCursor) && (
        <nav
          className="account-form-actions"
          aria-label="Scheduling access pages"
        >
          {cursor && (
            <Link href={accessHref(role)} prefetch={false}>
              First page
            </Link>
          )}
          {access.nextCursor && (
            <Link href={accessHref(role, access.nextCursor)} prefetch={false}>
              Next page
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
