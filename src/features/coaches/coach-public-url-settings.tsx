"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import {
  isCoachPublicHandleResult,
  type CoachPublicHandleResult,
} from "@/domain/coach-public-url";

export function CoachPublicUrlSettings({
  initial,
  visible,
  embedded = false,
}: {
  initial: CoachPublicHandleResult;
  visible: boolean;
  embedded?: boolean;
}) {
  const [result, setResult] = useState(initial);
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const heading = useId();
  async function request(confirm: boolean) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(
        "/api/coach/public-url",
        confirm && result.status === "ready"
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                username: result.username,
                expectedRevision: result.revision,
                consent,
              }),
            }
          : { cache: "no-store" },
      );
      const next: unknown = await response.json();
      if (!isCoachPublicHandleResult(next)) throw new Error("Invalid response");
      if (next.status === "ready") {
        setResult(next);
        setConsent(false);
        router.refresh();
      } else
        setError(
          next.status === "conflict"
            ? "Your username changed. Refresh URL settings and review its URL before confirming."
            : next.status === "signed-out"
              ? "Sign in again before confirming your public URL."
              : "Your public URL settings could not be verified. Refresh URL settings to check the saved state.",
        );
    } catch {
      setError(
        "Your confirmation could not be verified. Refresh URL settings to check its saved state.",
      );
    } finally {
      setPending(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void request(true);
  }
  const confirmation = result.status === "ready" && result.username && (
    <>
      <p>
        Your saved username is private until you confirm. Confirmation makes it
        public when your approved coach profile is visible. Your existing coach
        link keeps working until then.
      </p>
      <label className="coach-public-url-consent">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
          required={!embedded}
          disabled={pending}
        />{" "}
        I agree to make @{result.username} my public coach username.
      </label>
      <p>
        Changing your username replaces this link. Your old link stops opening
        your page, and someone else can claim the old username.
      </p>
      <button
        className="button dark"
        type={embedded ? "button" : "submit"}
        onClick={embedded ? () => void request(true) : undefined}
        disabled={pending || !consent}
      >
        {pending ? "Confirming…" : "Confirm public URL"}
      </button>
    </>
  );
  return (
    <section className="coach-public-url-settings" aria-labelledby={heading}>
      <h3 id={heading} className={embedded ? "sr-only" : undefined}>
        Your public coach URL
      </h3>
      {result.status !== "ready" ? (
        <p role="status">
          Your public URL settings are unavailable. Save your coach profile
          first, then refresh URL settings.
        </p>
      ) : !result.username ? (
        <p>
          Choose a username in{" "}
          <Link href="/account?section=login-security">
            Account → Login &amp; security
          </Link>
          , then return here to confirm its public URL. Your existing coach link
          keeps working.
        </p>
      ) : (
        <>
          {!embedded && (
            <>
              <p className="coach-public-url-preview">
                movx.club/@{result.username}
              </p>
              <p>
                <Link href="/account?section=login-security">
                  Change username
                </Link>
                {" in Account → Login & security to change this URL."}
              </p>
            </>
          )}
          {result.confirmed ? (
            <>
              <p role="status">
                Public username confirmed.{" "}
                {visible
                  ? "Your booking page is available at this URL."
                  : "This URL becomes available when your approved profile is visible."}
              </p>
              {visible && (
                <Link
                  className="button secondary"
                  href={`/@${result.username}`}
                  target={embedded ? "_blank" : undefined}
                  rel={embedded ? "noopener noreferrer" : undefined}
                >
                  Open your public coach URL
                </Link>
              )}
              <p>
                Changing your username replaces this link and makes the old
                username available again.
              </p>
            </>
          ) : embedded ? (
            confirmation
          ) : (
            <form onSubmit={submit}>{confirmation}</form>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {(error || result.status !== "ready") && (
        <button
          className="button secondary"
          type="button"
          disabled={pending}
          onClick={() => void request(false)}
        >
          {pending ? "Refreshing…" : "Refresh URL settings"}
        </button>
      )}
    </section>
  );
}
