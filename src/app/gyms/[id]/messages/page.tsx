import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import { gymCommunityPath } from "@/domain/gym-community";
import { gymMessagePath } from "@/domain/gym-workspace";
import { MembershipDirectoryAccess } from "@/features/communities/directory-access";
import { GymThreadPanel } from "@/app/gym-workspace/engagement-ui";
import { gymMessageThread } from "@/server/communities/gym-engagement";
import "@/features/communities/gym-workspace.css";

export const metadata = { title: "Message the gym", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!isCanonicalUuid(id)) notFound();
  const href = gymMessagePath(id);
  const result = await gymMessageThread(id, null);
  if (result.status === "signed-out") redirect(signInHref(href));
  if (result.status === "preview")
    return (
      <section className="protected-access-state">
        <h1>Message the gym</h1>
        <Link href={signInHref(href)}>Sign in to message</Link>
      </section>
    );
  if (
    result.status !== "authorized" ||
    !result.value.data ||
    !result.value.actorIdentity
  ) {
    return (
      <section className="protected-access-state">
        <h1>Gym conversation unavailable</h1>
        <Link href={gymCommunityPath(id)}>Back to gym</Link>
      </section>
    );
  }
  return (
    <MembershipDirectoryAccess
      subject={result.actor.authUserId}
      actorIdentity={result.value.actorIdentity}
      href={href}
      label="gym message"
    >
      <article className="gym-listing-page">
        <Link className="gym-back-link" href={gymCommunityPath(id)}>
          ← Back to gym
        </Link>
        <GymThreadPanel
          id={id}
          member={null}
          scope={result.value.scope}
          thread={result.value.data}
        />
      </article>
    </MembershipDirectoryAccess>
  );
}
