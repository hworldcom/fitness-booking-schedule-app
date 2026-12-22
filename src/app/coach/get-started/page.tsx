import Link from "next/link";
import { redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { COACH_GET_STARTED_HREF } from "@/domain/coach-workspace";
import { CoachApplicationGate } from "@/features/coaches/coach-application-gate";
import { CoachGetStarted } from "@/features/coaches/coach-get-started";
import { CoachWorkspaceOwnerBoundary } from "@/features/coaches/coach-workspace-owner-boundary";
import { currentCoachFirstSessionProgress } from "@/server/coaches/first-session-progress";
import { currentCoachAvailabilityWorkspace } from "@/server/coaches/service";

export const metadata = { title: "Get started coaching" };

export default async function Page() {
  const state = await currentCoachAvailabilityWorkspace(false);
  const signIn = signInHref(COACH_GET_STARTED_HREF);

  if (state.status === "signed-out") redirect(signIn);
  if (state.status === "forbidden") redirect(`${signIn}&reason=forbidden`);
  if (state.status === "preview")
    return (
      <section className="protected-access-state">
        <h1>Sign in to open your coach setup guide.</h1>
        <p>Use your coach account to see your progress and next steps.</p>
        <Link className="button dark" href={signIn}>
          Go to sign-in
        </Link>
      </section>
    );
  if (state.status !== "authorized")
    return (
      <section className="protected-access-state" role="alert">
        <h1>We couldn’t verify your coach workspace right now.</h1>
        <Link className="button secondary" href={COACH_GET_STARTED_HREF}>
          Try again
        </Link>
      </section>
    );
  if (!["approved", "demo"].includes(state.coachAccess.status))
    return <CoachApplicationGate access={state.coachAccess} />;

  const firstSession = state.coach
    ? await currentCoachFirstSessionProgress(state.actorScope)
    : "incomplete";

  return (
    <CoachWorkspaceOwnerBoundary
      scope={state.actorScope}
      actorIdentity={state.actorIdentity}
      returnHref={COACH_GET_STARTED_HREF}
    >
      <CoachGetStarted
        coach={state.coach}
        rules={state.rules}
        firstSession={firstSession}
        ownerDisplayName={state.ownerDisplayName}
      />
    </CoachWorkspaceOwnerBoundary>
  );
}
