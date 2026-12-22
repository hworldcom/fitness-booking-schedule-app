import Link from "next/link";
import { notFound } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import { GYM_INVITATION_PREFIX } from "@/domain/gym-workspace";
import { MembershipDirectoryAccess } from "@/features/communities/directory-access";
import { GymSaveForm } from "@/features/communities/gym-workspace-forms";
import { currentGymTeamInvitation } from "@/server/communities/gym-workspace-service";
import { respondToGymInvitationAction } from "./actions";
import "@/features/communities/gym-workspace.css";

export const metadata = {
  title: "Gym team invitation",
  robots: { index: false },
  referrer: "no-referrer" as const,
};
export const dynamic = "force-dynamic";

export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!isCanonicalUuid(token)) notFound();
  const result = await currentGymTeamInvitation(token);
  const href = GYM_INVITATION_PREFIX + token;
  if (result.status !== "authorized" || !result.value) {
    const signIn = result.status === "signed-out";
    const retry = result.status === "unavailable";
    return (
      <section className="protected-access-state">
        <h1>Gym team invitation</h1>
        <p>
          {signIn
            ? "Sign in or create a MovX account with the email your gym invited."
            : retry
              ? "We couldn’t verify this invitation."
              : "This invitation is unavailable for this account."}
        </p>
        <Link
          className="button secondary"
          href={signIn ? signInHref(href) : retry ? href : "/profile"}
          prefetch={false}
        >
          {signIn
            ? "Continue to sign in"
            : retry
              ? "Try again"
              : "Back to profile"}
        </Link>
        {signIn && (
          <Link
            href={`/register?intent=client&returnTo=${encodeURIComponent(href)}`}
            prefetch={false}
          >
            Create an account
          </Link>
        )}
      </section>
    );
  }
  const { invitation, scope, actorIdentity } = result.value;
  return (
    <MembershipDirectoryAccess
      subject={result.actor.authUserId}
      actorIdentity={actorIdentity}
      href={href}
      label="invitation"
    >
      <section className="gym-workspace-card gym-invitation-card">
        <h1>
          {invitation.accepted
            ? "Profile linked"
            : `Join ${invitation.gymName}’s Team`}
        </h1>
        <p>
          {invitation.accepted
            ? `Your MovX profile is linked to ${invitation.memberName} on ${invitation.gymName}’s roster.`
            : `Connect your MovX profile to the roster entry for ${invitation.memberName}. You’ll keep control of your profile, offers and hours.`}
        </p>
        <GymSaveForm
          operation="respond"
          save={respondToGymInvitationAction.bind(
            null,
            scope,
            token,
            !invitation.accepted,
          )}
        >
          <button className="gym-action primary" type="submit">
            {invitation.accepted ? "Unlink my profile" : "Accept invitation"}
          </button>
        </GymSaveForm>
        {!invitation.accepted && (
          <GymSaveForm
            operation="respond"
            save={respondToGymInvitationAction.bind(null, scope, token, false)}
          >
            <button className="gym-action" type="submit">
              Decline invitation
            </button>
          </GymSaveForm>
        )}
      </section>
    </MembershipDirectoryAccess>
  );
}
