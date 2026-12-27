import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CoachProfileEditor } from "@/features/coaches/coach-profile-editor";
import { CoachApplicationGate } from "@/features/coaches/coach-application-gate";
import { signInHref } from "@/auth/return-to";
import { supabasePublicConfig } from "@/auth/config";
import { resolveLocationSearchConfiguration } from "@/location";
import {
  confirmedPublicBookingSitePath,
  currentCoachEditor,
} from "@/server/coaches/service";
import { currentCoachPublicHandle } from "@/server/coaches/public-url-service";
import { CoachProfileCanvas } from "@/features/coaches/website/coach-profile-canvas";
import { loadCoachPagePresentation } from "@/app/_coaches/public-coach-page";
import { calendarDate, calendarHref } from "@/domain/coach-calendar";
import { availabilityHref } from "@/features/coaches/availability-editor-model";
import { isAvailabilityDate } from "@/domain/effective-availability";
import {
  BOOKING_SITE_IMPORT_HREF,
  BOOKING_SITE_SETUP_TITLE,
} from "@/domain/booking-site-import";
import { CoachWorkspaceOwnerBoundary } from "@/features/coaches/coach-workspace-owner-boundary";
import { BookingSiteDraftProvider } from "@/features/coaches/booking-site-draft";
import { BookingSiteImport } from "@/features/coaches/booking-site-import";
import { COACH_GET_STARTED_HREF } from "@/domain/coach-workspace";

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({
  searchParams,
}: Props): Promise<Metadata> {
  const query = await searchParams;
  return {
    title:
      query.setup === "import" && query.community === undefined
        ? BOOKING_SITE_SETUP_TITLE
        : "Your coach profile",
  };
}

export default async function Page({ searchParams }: Props) {
  const query = await searchParams;
  const importRequested = query.setup === "import";
  if (importRequested && query.community !== undefined) notFound();

  const state = await currentCoachEditor();
  const returnHref = importRequested
    ? BOOKING_SITE_IMPORT_HREF
    : "/profile/coach";
  const signIn = signInHref(returnHref);
  if (state.status !== "authorized") {
    if (state.status === "signed-out") {
      redirect(signIn);
    }
    if (state.status === "forbidden") {
      redirect(`${signIn}&reason=forbidden`);
    }
    if (state.status === "preview") {
      return (
        <section className="protected-access-state">
          <span className="eyebrow">COACH PROFILE</span>
          <h1>Sign in to create your coach profile.</h1>
          <p>
            Public coach browsing works without an account. Publishing or
            editing a profile requires a verified email-backed MovX identity.
          </p>
          <div className="protected-access-actions">
            <Link className="button dark" href={signIn}>
              Go to sign-in
            </Link>
            <Link className="button secondary" href="/explore">
              Browse coaches
            </Link>
          </div>
        </section>
      );
    }
    return (
      <section className="protected-access-state" role="alert">
        <span className="eyebrow">COACH PROFILE UNAVAILABLE</span>
        <h1>We couldn’t verify your coach profile right now.</h1>
        <p>No profile data was shown and no mutation was attempted.</p>
        <Link className="button secondary" href={returnHref}>
          Try again
        </Link>
      </section>
    );
  }
  if (
    state.coachAccess.status === "not-applied" ||
    state.coachAccess.status === "suspended"
  ) {
    return <CoachApplicationGate access={state.coachAccess} />;
  }
  const mayImport = ["approved", "demo"].includes(state.coachAccess.status);
  if (importRequested && mayImport) {
    const liveCoach =
      state.coach?.visibility === "visible" ? state.coach : null;
    const [publicUrl, liveUrl] = await Promise.all([
      currentCoachPublicHandle(),
      liveCoach
        ? confirmedPublicBookingSitePath(liveCoach.slug, liveCoach.profileId)
        : null,
    ]);
    const site = supabasePublicConfig()?.siteUrl;
    const browserSearch = resolveLocationSearchConfiguration(
      process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY,
    );
    const serverSearchAvailable =
      resolveLocationSearchConfiguration(process.env.GEOAPIFY_API_KEY)
        .status === "ready";
    return (
      <CoachWorkspaceOwnerBoundary
        scope={state.actorScope}
        actorIdentity={state.actorIdentity}
        returnHref={returnHref}
      >
        <BookingSiteDraftProvider key={state.actorScope}>
          <section className="protected-access-state">
            <Link href={COACH_GET_STARTED_HREF}>Back to Get Started</Link>
            <BookingSiteImport
              initialDisplayName={
                state.coach?.displayName ?? state.ownerDisplayName
              }
              publicUrl={publicUrl}
              coach={state.coach}
              liveUrl={liveUrl ?? undefined}
              siteHost={site ? new URL(site).host : "movx.club"}
              gyms={state.gyms}
              scope={state.actorScope}
              locationSearchConfiguration={
                browserSearch.status !== "ready" && serverSearchAvailable
                  ? { status: "server" }
                  : browserSearch
              }
            />
          </section>
        </BookingSiteDraftProvider>
      </CoachWorkspaceOwnerBoundary>
    );
  }
  if (state.coach && mayImport) {
    const [presentation, publicUrl] = await Promise.all([
      state.coach.visibility === "visible"
        ? loadCoachPagePresentation(state.coach!.slug, query, "/profile/coach")
        : Promise.resolve(null),
      currentCoachPublicHandle(),
    ]);
    // Public data is supplemental, and must belong to this exact owner.
    const publicProps =
      presentation?.status === "ready" &&
      presentation.props?.state.coach.profileId === state.coach.profileId
        ? presentation.props
        : null;
    const date =
      typeof query.date === "string" && isAvailabilityDate(query.date)
        ? query.date
        : calendarDate(new Date());
    return (
      <CoachProfileCanvas
        coach={state.coach}
        gyms={state.gyms}
        ownerDisplayName={state.ownerDisplayName}
        publicUrl={publicUrl}
        presentation={publicProps}
        locationSearchConfiguration={resolveLocationSearchConfiguration(
          process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY,
        )}
        scheduleLinks={{
          availability: availabilityHref(date),
          calendar: calendarHref({
            date,
            view: "week",
            type: "all",
            venueId: null,
            history: false,
          }),
        }}
      />
    );
  }
  return (
    <CoachProfileEditor
      coach={state.coach}
      gyms={state.gyms}
      ownerDisplayName={state.ownerDisplayName}
      coachAccess={state.coachAccess}
      applicationContact={state.applicationContact ?? null}
      publicUrl={await currentCoachPublicHandle()}
      locationSearchConfiguration={resolveLocationSearchConfiguration(
        process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY,
      )}
    />
  );
}
