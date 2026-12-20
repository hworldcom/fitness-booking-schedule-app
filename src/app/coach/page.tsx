import { CoachBookingsLegacyRedirect } from "@/features/coaches/coach-bookings-legacy-redirect";
import { connectionWorkspaceVersion } from "@/server/connections/workspace-version";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import {
  changeAvailabilityEditorAction,
  loadAvailabilityEditorAction,
} from "./availability-actions";
import { AvailabilityWorkspaceEditor } from "@/features/coaches/availability-workspace-editor";
import { availabilityMonth } from "@/features/coaches/availability-editor-model";
import {
  berlinAvailabilityDate,
  isAvailabilityDate,
} from "@/domain/effective-availability";
import { loadAvailabilityEditor } from "@/server/coaches/availability-editor-service";
import { CoachAvailabilityPanel } from "@/features/coaches/coach-availability-panel";
import { CoachApplicationGate } from "@/features/coaches/coach-application-gate";
import { ConnectionWorkspace } from "@/features/connections/connection-workspace";
import { UNAVAILABLE_CONNECTION_PAGES } from "@/features/connections/connection-model";
import "@/features/connections/connections.css";
import { CoachBookingRequestQueue } from "@/features/coaches/coach-booking-request-queue";
import { resolveCoachWorkspaceView } from "@/features/coaches/coach-workspace-view";
import { COACH_GET_STARTED_HREF } from "@/domain/coach-workspace";
import {
  currentOwnedCoachBookingRequestPage,
  currentOwnedCoachPendingRequestCount,
} from "@/server/coaches/booking-request-service";
import { coachBookingsSection } from "@/domain/coach-bookings-navigation";
import { CoachBookingsNavigation } from "@/features/coaches/coach-bookings-navigation";
import { CoachWorkspaceOwnerBoundary } from "@/features/coaches/coach-workspace-owner-boundary";
import { currentPrivateBookingWorkspace } from "@/server/coaches/booking-service";
import { currentCoachAvailabilityWorkspace } from "@/server/coaches/service";
import {
  calendarSelection,
  calendarPeriod,
  calendarHref,
  calendarQueryKey,
} from "@/domain/coach-calendar";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import { CoachCalendarWorkspace } from "@/features/coaches/coach-calendar-workspace";
import { CoachScheduleNavigation } from "@/features/coaches/coach-schedule-navigation";
import { loadCoachCalendar } from "@/server/coaches/calendar-service";
import { loadCoachCalendarAction } from "./calendar-actions";

export const metadata: Metadata = { title: "Coach workspace" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const isWorkspaceEntry = Object.keys(params).length === 0;
  const view = resolveCoachWorkspaceView(params.view);
  const bookingSection = coachBookingsSection(
    params.section,
    params.occurrence,
  );
  const selectedDate =
    typeof params.date === "string" && isAvailabilityDate(params.date)
      ? params.date
      : null;
  const date = selectedDate ?? berlinAvailabilityDate(new Date());
  const section =
    params.section === "availability" ? "availability" : "calendar";
  const selection = calendarSelection(params, date);
  const period = calendarPeriod(selection);
  const query = {
    ...period,
    type: selection.type,
    venueId: selection.venueId,
    ...(selection.sessionTypeId
      ? { sessionTypeId: selection.sessionTypeId }
      : {}),
    history: selection.history,
    after: null,
  };
  const calendarQuery = {
    from: query.from,
    through: query.through,
    type: query.type,
    venueId: query.venueId,
    ...(query.sessionTypeId ? { sessionTypeId: query.sessionTypeId } : {}),
    history: query.history,
    after: null,
  };
  const occurrence =
    typeof params.occurrence === "string" && isCanonicalUuid(params.occurrence)
      ? params.occurrence
      : undefined;
  const returnTo = isWorkspaceEntry
    ? "/coach"
    : view === "bookings"
      ? bookingSection === "requests"
        ? `/coach?view=bookings&section=requests${occurrence ? `&occurrence=${occurrence}` : ""}`
        : "/coach?view=bookings"
      : section === "calendar"
        ? calendarHref(selection)
        : `/coach?view=schedule&section=availability${selectedDate ? `&date=${selectedDate}` : ""}`;
  const [state, bookingState, requestState] = await Promise.all([
    currentCoachAvailabilityWorkspace(false),
    view === "bookings" && bookingSection === "sessions"
      ? currentPrivateBookingWorkspace()
      : null,
    view === "bookings" && bookingSection === "requests"
      ? currentOwnedCoachBookingRequestPage({ pageSize: 20 })
      : null,
  ]);
  if (state.status !== "authorized") {
    if (state.status === "signed-out") redirect(signInHref(returnTo));
    if (state.status === "forbidden") {
      redirect(`${signInHref(returnTo)}&reason=forbidden`);
    }
    if (state.status === "preview") {
      return (
        <section className="protected-access-state">
          <span className="eyebrow">COACH WORKSPACE</span>
          <h1>Sign in to manage coach availability.</h1>
          <p>
            Public profiles remain browsable without an account. Publishing
            private training times requires a verified MovX identity.
          </p>
          <div className="protected-access-actions">
            <Link className="button dark" href={signInHref(returnTo)}>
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
        <span className="eyebrow">COACH WORKSPACE UNAVAILABLE</span>
        <h1>We couldn’t verify your coach workspace right now.</h1>
        <p>No coach or availability data was shown.</p>
        <Link className="button secondary" href={returnTo}>
          Try again
        </Link>
      </section>
    );
  }

  const mayInitiate =
    state.coachAccess.status === "approved" ||
    state.coachAccess.status === "demo";
  if (isWorkspaceEntry && mayInitiate) redirect(COACH_GET_STARTED_HREF);

  const coachBookings =
    bookingState?.status === "authorized" ? bookingState.coachBookings : null;
  const coachRequestPage =
    requestState?.status === "authorized" ? requestState.page : null;
  const pendingCount =
    view === "bookings" &&
    (mayInitiate || state.coachAccess.status === "suspended")
      ? await currentOwnedCoachPendingRequestCount(state.actorScope)
      : null;
  const bookingContent = (
    <div className="coach-bookings-workspace">
      <CoachBookingsLegacyRedirect active={bookingSection} />
      <CoachBookingsNavigation
        active={bookingSection}
        pendingCount={pendingCount}
      />
      {bookingSection === "requests" ? (
        <CoachBookingRequestQueue
          key={`${state.actorScope}:${occurrence ?? "all"}`}
          initialPage={coachRequestPage}
          selectedSlotId={occurrence}
        />
      ) : (
        <ConnectionWorkspace
          role="coach"
          view="sessions"
          bookings={coachBookings}
          referenceTime={new Date().toISOString()}
          initialPages={UNAVAILABLE_CONNECTION_PAGES}
          key={state.actorScope}
          sourceVersion={connectionWorkspaceVersion(state.actorScope, "coach", [
            coachBookings,
            coachRequestPage,
            state.coachAccess.status,
          ])}
          mayInitiate={mayInitiate}
        />
      )}
    </div>
  );

  const suspendedCalendar =
    state.coachAccess.status === "suspended" &&
    view === "schedule" &&
    section === "calendar";
  if (!mayInitiate && !suspendedCalendar) {
    const gate = (
      <CoachApplicationGate
        access={state.coachAccess}
        existingBookings={
          state.coachAccess.status === "suspended" && view === "bookings"
            ? bookingContent
            : undefined
        }
      />
    );
    return state.coachAccess.status === "suspended" && view === "bookings" ? (
      <CoachWorkspaceOwnerBoundary
        scope={state.actorScope}
        actorIdentity={state.actorIdentity}
        returnHref={returnTo}
        allowSuspended
      >
        {gate}
      </CoachWorkspaceOwnerBoundary>
    ) : (
      gate
    );
  }

  const month = availabilityMonth(date);
  const availability =
    view === "schedule" && section === "availability" && state.coach
      ? await loadAvailabilityEditor(
          month.from,
          month.through,
          state.actorScope,
        )
      : null;
  const calendar =
    view === "schedule" && section === "calendar" && state.coach
      ? await loadCoachCalendar(calendarQuery, state.actorScope)
      : null;

  const workspace = (
    <CoachAvailabilityPanel
      coach={state.coach}
      view={view}
      bookingContent={view === "bookings" ? bookingContent : undefined}
      ownerDisplayName={state.ownerDisplayName}
      allowScheduleHistory={section === "calendar"}
      scheduleContent={
        <>
          <CoachScheduleNavigation active={section} date={date} />
          {section === "calendar" ? (
            calendar?.status === "ready" ? (
              <CoachCalendarWorkspace
                key={`${state.actorScope}:${calendarQueryKey(calendarQuery)}:${calendar.data.page.version}`}
                initial={calendar.data}
                selection={selection}
                load={loadCoachCalendarAction}
              />
            ) : (
              <section className="coach-calendar-unavailable" role="alert">
                <h2>Calendar unavailable</h2>
                <p>
                  {calendar?.message ??
                    "The calendar could not be verified. Reload to try again."}
                </p>
                <Link
                  className="button secondary"
                  href={calendarHref(selection)}
                >
                  Try again
                </Link>
              </section>
            )
          ) : availability?.status === "ready" ? (
            <AvailabilityWorkspaceEditor
              key={`${state.actorScope}:${date}`}
              initial={availability.data}
              initialDate={date}
              initialTab={selectedDate ? "dates" : "weekly"}
              actions={{
                load: loadAvailabilityEditorAction,
                change: changeAvailabilityEditorAction,
              }}
            />
          ) : (
            <section className="coach-workspace-gate" role="alert">
              <h2>Availability could not be loaded.</h2>
              <p>
                {availability?.message ?? "Reload the workspace to try again."}
              </p>
              <Link className="button secondary" href={returnTo}>
                Try again
              </Link>
            </section>
          )}
        </>
      }
    />
  );
  return view === "bookings" ? (
    <CoachWorkspaceOwnerBoundary
      scope={state.actorScope}
      actorIdentity={state.actorIdentity}
      returnHref={returnTo}
      allowSuspended
    >
      {workspace}
    </CoachWorkspaceOwnerBoundary>
  ) : suspendedCalendar ? (
    <CoachApplicationGate
      access={state.coachAccess}
      existingBookings={workspace}
    />
  ) : (
    workspace
  );
}
