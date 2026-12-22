"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { requestAccountDetails } from "@/account/client";
import {
  normalizeUsername,
  type AccountDetails,
  type AccountResult,
} from "@/account/contracts";
import type { CoachPublicHandleResult } from "@/domain/coach-public-url";
import { CoachPublicUrlSettings } from "./coach-public-url-settings";

type UsernameState = Pick<AccountDetails, "username" | "revision">;

export function BookingSiteImportLink({
  active,
  publicUrl,
  visible,
  username,
  onUsernameChange,
  onUsernameSaved,
}: {
  active: boolean;
  publicUrl?: CoachPublicHandleResult;
  visible: boolean;
  username: string;
  onUsernameChange: (value: string) => void;
  onUsernameSaved: (value: string) => void;
}) {
  const router = useRouter();
  const inputId = useId();
  const hasInitialUrl = publicUrl?.status === "ready";
  const [account, setAccount] = useState<UsernameState | null>(
    hasInitialUrl
      ? { username: publicUrl.username, revision: publicUrl.revision }
      : null,
  );
  const [pending, setPending] = useState(!hasInitialUrl);
  const [editingSavedName, setEditingSavedName] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [message, setMessage] = useState("");
  const saving = useRef(false);
  const normalized = normalizeUsername(username);
  const canSave =
    active &&
    account &&
    normalized &&
    normalized !== account.username &&
    !pending &&
    !needsRefresh;

  const receiveAccount = useCallback(
    (result: AccountResult) => {
      if (result.status === "ready") {
        const { username, revision } = result.details;
        setAccount({ username, revision });
        if (username) {
          onUsernameChange(username);
          onUsernameSaved(username);
        }
        setMessage("");
        setNeedsRefresh(false);
      } else {
        setNeedsRefresh(true);
        setMessage(
          "We couldn’t verify your current username. Refresh to try again.",
        );
      }
      setPending(false);
    },
    [onUsernameChange, onUsernameSaved],
  );

  useEffect(() => {
    if (hasInitialUrl) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15000),
    ]);
    void requestAccountDetails(undefined, signal).then((result) => {
      if (!controller.signal.aborted) receiveAccount(result);
    });
    return () => controller.abort();
  }, [hasInitialUrl, receiveAccount]);

  function cancelUsernameEdit() {
    if (account?.username) onUsernameChange(account.username);
    setEditingSavedName(false);
    setMessage("");
  }

  async function saveUsername() {
    if (!canSave || saving.current) return;
    saving.current = true;
    setPending(true);
    setMessage("");
    try {
      const result = await requestAccountDetails(
        {
          section: "login-security",
          username: normalized,
          revision: account.revision,
        },
        AbortSignal.timeout(15000),
      );
      if (result.status === "ready") {
        const { username, revision } = result.details;
        if (username !== normalized) {
          setNeedsRefresh(true);
          setMessage("Refresh to check which username was saved.");
          return;
        }
        setAccount({ username, revision });
        onUsernameChange(username);
        onUsernameSaved(username);
        setEditingSavedName(false);
        router.refresh();
      } else if (result.status === "username-taken") {
        setMessage("This username is taken. Try another one.");
      } else {
        setNeedsRefresh(true);
        setMessage(
          "We couldn’t verify the change. Refresh your username before trying again.",
        );
      }
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <div className="booking-site-link-settings">
      {account?.username && !editingSavedName ? (
        <>
          <strong>movx.club/@{account.username}</strong>
          <button
            type="button"
            className="button secondary"
            onClick={() => setEditingSavedName(true)}
          >
            Change username
          </button>
          {publicUrl?.status === "ready" ? (
            <CoachPublicUrlSettings
              key={`${account.username}:${account.revision}`}
              initial={{
                ...publicUrl,
                username: account.username,
                revision: account.revision,
                confirmed:
                  publicUrl.confirmed &&
                  publicUrl.username === account.username,
              }}
              visible={visible}
              embedded
            />
          ) : (
            <p>
              Save your coach profile, then confirm this link in Profile
              settings.
            </p>
          )}
        </>
      ) : (
        <>
          <label className="sr-only" htmlFor={inputId}>
            Booking site username
          </label>
          <div className="booking-site-link-input">
            <span aria-hidden="true">movx.club/@</span>
            <input
              id={inputId}
              value={username}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              maxLength={31}
              aria-describedby={`${inputId}-help`}
              disabled={pending || !account}
              onChange={(event) => {
                onUsernameChange(event.target.value);
                if (!needsRefresh) setMessage("");
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                void saveUsername();
              }}
            />
          </div>
          <p id={`${inputId}-help`}>
            Use 3–30 letters, numbers or underscores, starting with a letter.
          </p>
          {account?.username && (
            <p>
              Saving a new username changes your booking site link. If your link
              is already confirmed, the old address stops opening your page.
            </p>
          )}
          <button
            type="button"
            className="button secondary"
            disabled={!canSave}
            onClick={() => void saveUsername()}
          >
            {pending ? "Checking username…" : "Save username"}
          </button>
          {account?.username && (
            <button
              type="button"
              className="booking-site-setup-text-action"
              onClick={cancelUsernameEdit}
              disabled={pending}
            >
              Cancel username change
            </button>
          )}
        </>
      )}
      {message && <p role="alert">{message}</p>}
      {needsRefresh && (
        <button
          type="button"
          className="button secondary"
          disabled={pending}
          onClick={() => {
            setPending(true);
            void requestAccountDetails(
              undefined,
              AbortSignal.timeout(15000),
            ).then(receiveAccount);
          }}
        >
          Refresh username
        </button>
      )}
    </div>
  );
}
