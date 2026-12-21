import {
  coachAthletesHref,
  coachAthletesSection,
} from "@/domain/coach-athletes-navigation";
import { CoachAthletesWorkspace } from "@/features/coaches/coach-athletes-workspace";
import { CoachWorkspaceOwnerBoundary } from "@/features/coaches/coach-workspace-owner-boundary";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { ProtectedAccessUnavailable } from "@/features/auth/protected-access";
import { CoachApplicationGate } from "@/features/coaches/coach-application-gate";
import { CoachAthleteRoster } from "@/features/coaches/athlete-roster";
import { CommunityRequestDecision } from "@/features/communities/request-decision";
import { communityPageCursor } from "@/domain/coach-community";
import { ownedCommunityMembers } from "@/server/coaches/community-service";
import "@/features/communities/directory.css";
import { currentCoachAthletes } from "@/server/connections/coach-athletes-service";
import { currentCoachAvailabilityWorkspace } from "@/server/coaches/service";

export const metadata: Metadata = { title: "My athletes" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const section = coachAthletesSection(params.section);
  if (section === "requests") redirect(coachAthletesHref("members"));
  const after = communityPageCursor(params.after);
  const requestsAfter = communityPageCursor(params.requestsAfter);
  if (after === false || requestsAfter === false)
    redirect(coachAthletesHref(section));
  const returnHref =
    coachAthletesHref(section) +
    (section === "members" && after ? `&after=${after}` : "") +
    (section === "members" && requestsAfter
      ? `&requestsAfter=${requestsAfter}`
      : "");
  const state = await currentCoachAvailabilityWorkspace(false);
  if (state.status === "signed-out") redirect(signInHref(returnHref));
  if (state.status === "forbidden")
    redirect(`${signInHref(returnHref)}&reason=forbidden`);
  if (state.status === "preview") {
    return (
      <section className="protected-access-state">
        <span className="eyebrow">MY ATHLETES</span>
        <h1>Sign in to see your athletes.</h1>
        <p>
          Your athlete roster and community memberships are private to your
          account.
        </p>
        <Link href={signInHref(returnHref)} className="button dark">
          Go to sign-in
        </Link>
      </section>
    );
  }
  if (state.status !== "authorized") return <ProtectedAccessUnavailable />;

  const mayInitiate =
    state.coachAccess.status === "approved" ||
    state.coachAccess.status === "demo";
  if (!mayInitiate && state.coachAccess.status !== "suspended")
    return <CoachApplicationGate access={state.coachAccess} />;

  const filter = params.status === "external" ? "external" : "all";
  const roster =
    section === "connected"
      ? await currentCoachAthletes(state.actorScope, filter)
      : null;
  const members =
    section === "members" && mayInitiate
      ? await ownedCommunityMembers(state.actorScope, after, requestsAfter)
      : null;
  const content =
    section === "connected" ? (
      <CoachAthleteRoster
        key={`${state.actorScope}:${filter}`}
        scope={state.actorScope}
        filter={filter}
        initialPage={roster?.status === "ready" ? roster.page : null}
        mayInitiate={mayInitiate}
        initialAdd={params.add === "1"}
      />
    ) : (
      <CoachAthletesWorkspace active="members">
        {members?.status === "ready" && (
          <section
            className="community-directory"
            aria-labelledby="community-requests-title"
          >
            <h2 id="community-requests-title">Join requests</h2>
            {members.requests.items.length ? (
              <ul className="community-directory-list">
                {members.requests.items.map((request) => (
                  <li key={`${request.id}:${request.revision}`}>
                    <span>{request.name}</span>
                    <CommunityRequestDecision
                      request={request}
                      scope={members.decisionScope}
                      href={returnHref}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {requestsAfter
                  ? "No more requests on this page."
                  : "No pending join requests."}
              </p>
            )}
            {requestsAfter && (
              <Link href={coachAthletesHref("members")}>
                Back to first page
              </Link>
            )}
            {members.requests.nextCursor && (
              <Link
                href={`${coachAthletesHref("members")}&requestsAfter=${members.requests.nextCursor}`}
              >
                More requests
              </Link>
            )}
          </section>
        )}
        <section className="community-directory" aria-label="Community members">
          {members?.status !== "ready" ? (
            <p role="status">
              We couldn’t verify your community members.{" "}
              <a href={returnHref}>Try again</a>
            </p>
          ) : members.page.items.length ? (
            <ul className="community-directory-list">
              {members.page.items.map(({ id, name }) => (
                <li key={id}>{name}</li>
              ))}
            </ul>
          ) : (
            <p>
              {after
                ? "No more members on this page."
                : "Your community has no members yet."}
            </p>
          )}
          <div className="community-directory-links">
            {after && (
              <Link href={coachAthletesHref("members")}>
                Back to first page
              </Link>
            )}
            {members?.status === "ready" && members.page.nextCursor && (
              <Link
                href={`${coachAthletesHref("members")}&after=${members.page.nextCursor}`}
              >
                More members
              </Link>
            )}
          </div>
        </section>
      </CoachAthletesWorkspace>
    );
  return (
    <CoachWorkspaceOwnerBoundary
      scope={state.actorScope}
      actorIdentity={state.actorIdentity}
      returnHref={returnHref}
      allowSuspended
    >
      {state.coachAccess.status === "suspended" ? (
        <CoachApplicationGate
          access={state.coachAccess}
          headingLevel={2}
          existingBookings={content}
        />
      ) : (
        content
      )}
    </CoachWorkspaceOwnerBoundary>
  );
}
