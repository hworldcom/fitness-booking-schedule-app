"use client";

import { useActionState, useState } from "react";
import { saveMemberProfileSharing } from "@/app/profile/share-actions";
import {
  memberPublicHref,
  type OwnedMemberProfileLink,
} from "@/domain/member-profile";

export function MemberProfileSharing({
  initial,
  origin,
}: {
  initial: OwnedMemberProfileLink;
  origin: string;
}) {
  const [copied, setCopied] = useState("");
  const [state, submit, pending] = useActionState(
    saveMemberProfileSharing.bind(null, initial.profileId),
    { link: null, message: "" },
  );
  const { enabled, slug, revision } = state.link ?? initial;
  const url =
    enabled && slug ? new URL(memberPublicHref(slug), origin).href : null;
  return (
    <section
      className="account-profile-privacy-note"
      aria-labelledby="public-profile-link-title"
    >
      <div>
        <h2 id="public-profile-link-title">Public profile link</h2>
        <p>
          Enable sharing to let anyone with the link see your display name and
          current profile photo.
        </p>
        {url && (
          <div className="protected-access-actions">
            <a href={url} className="button secondary">
              View public profile
            </a>
            <button
              type="button"
              className="button secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  setCopied("Link copied.");
                } catch {
                  setCopied("Open your public profile to copy the address.");
                }
              }}
            >
              Copy link
            </button>
          </div>
        )}
        <form action={submit} className="protected-access-actions">
          <input type="hidden" name="revision" value={revision} />
          <button
            type="submit"
            className="button secondary"
            name="sharing"
            value={enabled ? "disable" : "enable"}
            disabled={pending}
            onClick={() => setCopied("")}
          >
            {pending
              ? "Saving…"
              : enabled
                ? "Disable public link"
                : "Enable public link"}
          </button>
        </form>
        <p role="status">{copied || state.message}</p>
      </div>
    </section>
  );
}
