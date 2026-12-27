import { CoachBookingsNavigation } from "@/features/coaches/coach-bookings-navigation";
import { currentOwnedCoachPendingRequestCount } from "@/server/coaches/booking-request-service";
import "server-only";
import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { currentCoachAvailabilityWorkspace } from "@/server/coaches/service";
import { CoachApplicationGate } from "@/features/coaches/coach-application-gate";
import { CoachWorkspaceFrame } from "@/features/coaches/coach-workspace-frame";
import { CoachWorkspaceOwnerBoundary } from "@/features/coaches/coach-workspace-owner-boundary";

type CoachWorkspaceContext = {
  providerName: string;
  availabilityScope: string;
};

export async function CoachWorkspacePage({
  active,
  focused = false,
  returnHref,
  children,
}: {
  returnHref: string;
  children: ReactNode | ((context: CoachWorkspaceContext) => ReactNode);
  active: "types" | "new-booking";
  focused?: boolean;
}) {
  const state = await currentCoachAvailabilityWorkspace(false);
  if (state.status !== "authorized") {
    if (state.status === "signed-out") redirect(signInHref(returnHref));
    if (state.status === "forbidden")
      redirect(`${signInHref(returnHref)}&reason=forbidden`);
    return (
      <section className="protected-access-state" role="alert">
        <span className="eyebrow">COACH WORKSPACE</span>
        <h1>
          {state.status === "preview"
            ? "Sign in to manage your coach workspace."
            : "We couldn’t verify your coach workspace right now."}
        </h1>
        <p>No coach or scheduling data was shown.</p>
        <Link
          className="button secondary"
          href={
            state.status === "preview" ? signInHref(returnHref) : returnHref
          }
        >
          {state.status === "preview" ? "Go to sign-in" : "Try again"}
        </Link>
      </section>
    );
  }
  if (
    active === "types" &&
    !focused &&
    state.coachAccess.status === "suspended"
  )
    redirect("/coach?view=bookings");
  if (!["approved", "demo"].includes(state.coachAccess.status))
    return <CoachApplicationGate access={state.coachAccess} />;
  const pendingCount = focused
    ? null
    : await currentOwnedCoachPendingRequestCount(state.actorScope);
  const content =
    typeof children === "function"
      ? children({
          providerName: state.coach?.displayName || state.ownerDisplayName,
          availabilityScope: state.actorScope,
        })
      : children;
  return (
    <CoachWorkspaceOwnerBoundary
      scope={state.actorScope}
      actorIdentity={state.actorIdentity}
      returnHref={returnHref}
    >
      {focused ? (
        content
      ) : (
        <CoachWorkspaceFrame
          coach={state.coach}
          ownerDisplayName={state.ownerDisplayName}
        >
          <CoachBookingsNavigation
            active={active}
            pendingCount={pendingCount}
            newBookingHref={active === "new-booking" ? returnHref : undefined}
          />
          {content}
        </CoachWorkspaceFrame>
      )}
    </CoachWorkspaceOwnerBoundary>
  );
}
