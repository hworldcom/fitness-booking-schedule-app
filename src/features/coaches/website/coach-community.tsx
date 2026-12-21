"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signInHref } from "@/auth/return-to";
import { changeCoachCommunityMembership } from "@/app/_coaches/community-actions";
import type {
  CoachCommunityMembership,
  MembershipCommand,
} from "@/domain/coach-community";

export function CoachCommunity({
  slug,
  pathname,
  initial,
  view = "profile",
}: {
  slug: string;
  pathname: string;
  initial: CoachCommunityMembership;
  view?: "profile" | "joined" | "following";
}) {
  const [state, action, pending] = useActionState(
    changeCoachCommunityMembership,
    initial,
  );
  if (state.status === "preview" || state.status === "owner") return null;
  if (state.status === "signed-out") {
    const signIn = signInHref(pathname);
    return (
      <section className="coach-website-community" aria-label="Coach community">
        <Link
          className="coach-website-secondary"
          href={signIn}
          aria-label="Sign in to follow"
        >
          Follow
        </Link>
        <Link
          className="coach-website-secondary"
          href={signIn}
          aria-label="Sign in to request to join"
        >
          Request to join
        </Link>
      </section>
    );
  }
  if (state.status !== "ready") {
    if (initial.status !== "ready") return null;
    return (
      <section className="coach-website-community" aria-label="Coach community">
        <p role="status">We couldn’t verify your current access.</p>
        <a className="coach-website-secondary" href={pathname}>
          Reload community status
        </a>
      </section>
    );
  }

  const showFollow =
    view === "profile" || (view === "following" && state.following);
  const showRequest = view === "profile" || (view === "joined" && state.member);
  const joinIntent = state.member
    ? "leave"
    : state.requestStatus === "pending"
      ? "withdraw"
      : "request";
  const joinLabel = {
    leave: "Leave community",
    withdraw: "Withdraw request",
    request: "Request to join",
  }[joinIntent];
  const statusText = state.member
    ? "Community member"
    : state.requestStatus === "pending"
      ? "Request pending"
      : state.requestStatus === "declined"
        ? "Request declined"
        : null;

  const scope = state.scope;

  function control(
    intent: MembershipCommand["intent"],
    label: string,
    revision: number,
    operationId: string,
  ) {
    return (
      <form action={action}>
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="intent" value={intent} />
        <input type="hidden" name="scope" value={scope} />
        <input type="hidden" name="revision" value={revision} />
        <input type="hidden" name="operationId" value={operationId} />
        <button
          type="submit"
          className="coach-website-secondary"
          disabled={pending}
        >
          {label}
        </button>
      </form>
    );
  }

  return (
    <section
      className="coach-website-community"
      aria-label="Coach community"
      aria-busy={pending}
    >
      {showFollow &&
        control(
          state.following ? "unfollow" : "follow",
          state.following ? "Unfollow" : "Follow",
          state.followRevision,
          state.followOperationId,
        )}
      {view === "profile" && statusText && <p role="status">{statusText}</p>}
      {showRequest &&
        control(joinIntent, joinLabel, state.revision, state.operationId)}
    </section>
  );
}
