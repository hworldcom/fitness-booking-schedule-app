import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { MembershipDirectoryAccess } from "@/features/communities/directory-access";
import { communityPageCursor } from "@/domain/coach-community";
import { MY_COMMUNITIES_PATH } from "@/domain/workspace-navigation";
import { gymCommunityPath } from "@/domain/gym-community";
import { CoachCommunity } from "@/features/coaches/website/coach-community";
import { PendingInvitationNotice } from "@/features/external-clients/pending-invitation-notice";
import { joinedCommunities } from "@/server/coaches/community-service";
import { myGymCommunities } from "@/server/communities/gym-engagement";
import { currentPendingCoachInvitation } from "@/server/external-clients/pending-invitation";
import "@/features/coaches/website/public-coach-website.css";
import "@/features/connections/connections.css";
import "@/features/communities/directory.css";

export const metadata: Metadata = { title: "Communities" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    after?: string | string[];
    view?: string | string[];
  }>;
}) {
  const query = await searchParams;
  const view = query.view === "following" ? "following" : "joined";
  const followingHref = `${MY_COMMUNITIES_PATH}?view=following`;
  const firstPage = view === "following" ? followingHref : MY_COMMUNITIES_PATH;
  const pageHref = (cursor: string) =>
    `${firstPage}${view === "following" ? "&" : "?"}after=${cursor}`;
  const after = communityPageCursor(query.after);
  if (after === false) redirect(firstPage);
  const href = after ? pageHref(after) : firstPage;
  const [result, invitation, gymResult] = await Promise.all([
    joinedCommunities(after, view),
    currentPendingCoachInvitation(),
    after ? null : myGymCommunities(),
  ]);
  if (result.status === "signed-out") redirect(signInHref(href));
  const gymUnavailable =
    gymResult !== null &&
    (gymResult.status !== "authorized" || gymResult.value.data === null);
  const gyms =
    gymResult?.status === "authorized"
      ? (gymResult.value.data ?? []).filter((gym) =>
          view === "following" ? gym.following : gym.membership === "approved",
        )
      : [];

  const content = (
    <section className="customer-workspace community-directory">
      <header className="customer-workspace-heading">
        <h1>Communities</h1>
        <Link className="button secondary" href="/create-community">
          Create a community
        </Link>
      </header>
      <nav
        className="workspace-section-navigation"
        aria-label="Communities sections"
      >
        <Link
          href={MY_COMMUNITIES_PATH}
          aria-current={view === "joined" ? "page" : undefined}
        >
          Joined
        </Link>
        <Link
          href={followingHref}
          aria-current={view === "following" ? "page" : undefined}
        >
          Following
        </Link>
      </nav>
      <PendingInvitationNotice invitation={invitation} />
      {result.status === "preview" ? (
        <Link className="button dark" href={signInHref(href)}>
          Sign in to see your memberships
        </Link>
      ) : result.status !== "ready" ? (
        <p role="status" className="customer-communities-empty">
          We couldn’t verify your memberships. <a href={href}>Try again</a>
        </p>
      ) : (
        <>
          {result.page.items.length ? (
            <ul className="community-directory-list">
              {result.page.items.map(({ id, slug, name, membership }) => (
                <li key={id}>
                  {name ? (
                    <Link href={`/coaches/${slug}`}>{name}</Link>
                  ) : (
                    <strong>Community unavailable</strong>
                  )}
                  <CoachCommunity
                    key={`${view}:${membership.scope}:${membership.revision}:${membership.followRevision}`}
                    slug={slug}
                    pathname={href}
                    initial={membership}
                    view={view}
                  />
                </li>
              ))}
            </ul>
          ) : gyms.length || gymUnavailable ? null : !after ? (
            <p className="customer-communities-empty">
              {view === "following"
                ? "You aren’t following any communities yet."
                : "You haven’t joined a community yet."}
            </p>
          ) : (
            <p className="customer-communities-empty">
              No more communities on this page.
            </p>
          )}
          {gyms.length > 0 && (
            <section aria-labelledby="my-gym-communities">
              <h2 id="my-gym-communities">Gyms &amp; studios</h2>
              <ul className="community-directory-list">
                {gyms.map((gym) => (
                  <li key={gym.id}>
                    <Link href={gymCommunityPath(gym.id)}>{gym.name}</Link>
                    <span>{gym.location}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {gymUnavailable && (
            <p role="status" className="customer-communities-empty">
              We couldn’t verify your gym communities.{" "}
              <Link href={href}>Try again</Link>
            </p>
          )}
          <div className="community-directory-links">
            <Link className="button secondary" href="/explore/communities">
              Explore communities
            </Link>
            {after && <Link href={firstPage}>Back to first page</Link>}
            {result.page.nextCursor && (
              <Link href={pageHref(result.page.nextCursor)}>
                More communities
              </Link>
            )}
          </div>
        </>
      )}
    </section>
  );
  return result.status === "ready" ? (
    <MembershipDirectoryAccess
      subject={result.subject}
      actorIdentity={result.actorIdentity}
      href={href}
    >
      {content}
    </MembershipDirectoryAccess>
  ) : (
    content
  );
}
