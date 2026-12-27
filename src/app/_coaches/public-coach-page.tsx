import {
  visibleCoachAppointmentCovers,
  visibleEventPhotos,
} from "@/server/group-sessions/event-photo-service";
import { ActivityDetail } from "@/features/activities/activity-detail";
import { ActivityPhotoGallery } from "@/features/event-photos/gallery";
import { DEFAULT_APPOINTMENT_COVER } from "@/features/session-types/activity-cover";
import { publicSessionCatalog } from "@/server/coaches/typed-session-service";
import { TypeFirstBooking } from "@/features/session-types/public-booking";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CoachProfileUnavailable } from "@/features/coaches/coach-profile-unavailable";
import { PublicCoachWebsite } from "@/features/coaches/website/public-coach-website";
import { CoachMarketplace } from "@/features/coaches/coach-marketplace";
import { currentClientCoachMarketplaceWorkspace } from "@/server/coaches/booking-request-service";
import {
  publicWebsiteProfile,
  publicWebsiteOrigin,
  publicCoachWebsiteGroups,
} from "@/server/coaches/public-website-page";
import { currentPublicCoachMedia } from "@/server/coaches/media-service";
import { publicPrivateScheduleSummary } from "@/server/coaches/private-schedule-summary-service";
import { PrivateScheduleAccess } from "@/features/coaches/private-schedule-access";
import "@/features/coaches/public-schedule.css";
import "@/features/coaches/website/coach-media.css";
import { calendarDate } from "@/domain/coach-calendar";
import { coachRedirectHref } from "@/domain/coach-public-url";
import { sessionUuid } from "@/domain/session-types";
import {
  coachCommunityMembership,
  publicCommunityMemberCount,
} from "@/server/coaches/community-service";
import { CoachCommunity } from "@/features/coaches/website/coach-community";
import { publicCoachGymSchedule } from "@/server/communities/gym-workspace-service";
import {
  publicScheduleSelection,
  publicScheduleSlots,
} from "@/domain/public-coach-schedule";

export async function loadCoachPagePresentation(
  slug: string,
  query: Record<string, string | string[] | undefined> = {},
  schedulePath?: "/profile/coach",
) {
  const state = await publicWebsiteProfile(slug);
  if (state.status !== "ready") {
    return { status: state.status };
  }
  let catalog;
  let catalogUnavailable = false;
  try {
    catalog = await publicSessionCatalog(slug);
    catalogUnavailable = catalog === null;
  } catch {
    catalogUnavailable = true;
  }
  const requestedType = sessionUuid(query.session)
    ? query.session.toLowerCase()
    : undefined;
  const selectedType = catalog?.enabled
    ? catalog.types.find(
        (type) =>
          type.id === requestedType &&
          type.format === "private" &&
          type.bookable &&
          !type.archived,
      )
    : undefined;
  const selectedTypeId = selectedType?.id;
  const [
    groups,
    gymSchedule,
    summary,
    media,
    community,
    memberCount,
    appointmentCovers,
    selectedPhotos,
  ] = await Promise.all([
    publicCoachWebsiteGroups(slug),
    publicCoachGymSchedule(state.coach.profileId),
    publicPrivateScheduleSummary(
      slug,
      catalog ?? null,
      state.slots,
      state.databaseTime,
    ),
    currentPublicCoachMedia(slug),
    schedulePath ? null : coachCommunityMembership(slug),
    publicCommunityMemberCount(slug),
    visibleCoachAppointmentCovers(
      catalog?.types
        .filter(
          (type) =>
            type.format === "private" && type.bookable && !type.archived,
        )
        .map(({ id }) => id) ?? [],
    ),
    selectedTypeId
      ? visibleEventPhotos({ eventId: selectedTypeId, appointment: "owned" })
      : null,
  ]);
  const path = schedulePath ?? state.coach.publicPath ?? `/coaches/${slug}`;
  const website =
    !schedulePath && state.website
      ? {
          ...state.website,
          content: {
            ...state.website.content,
            introduction: "",
            approach: "",
            experience: "",
            faqs: [],
          },
        }
      : state.website;
  const selection = publicScheduleSelection(query.date, state.databaseTime);
  const weekSlots = publicScheduleSlots(state.slots, state.databaseTime).filter(
    (slot) => selection.dates.includes(calendarDate(slot.startsAt)),
  );
  const bookingState = await currentClientCoachMarketplaceWorkspace(
    catalog?.enabled ? [] : weekSlots.map((slot) => slot.id),
  );
  const actor =
    bookingState.status === "authorized"
      ? {
          status: "authorized" as const,
          actorProfileId: bookingState.actorProfileId,
          subject: bookingState.subject,
          actorIdentity: bookingState.actorIdentity,
          bookings: bookingState.bookings.filter(
            (booking) => booking.coachProfileId === state.coach.profileId,
          ),
          pendingRequests: bookingState.pendingRequests.filter(
            (request) => request.coachProfileId === state.coach.profileId,
          ),
        }
      : bookingState;
  const privateSchedule = (
    <PrivateScheduleAccess
      expected={
        actor.status === "authorized"
          ? { subject: actor.subject, actorIdentity: actor.actorIdentity }
          : null
      }
      summary={summary}
      selectedTypeId={selectedTypeId}
      selectedTypeName={selectedType?.name}
      sectionId={selectedType ? null : "private-schedule"}
      returnTo={coachRedirectHref(path, {
        date: requestedType ? query.date : selection.date,
        session: catalogUnavailable ? requestedType : selectedTypeId,
        section: "private-schedule",
      })}
    >
      {actor.status !== "authorized" ? null : catalogUnavailable ? (
        <section
          id="private-schedule"
          tabIndex={-1}
          className="coach-open-slots public-schedule"
          aria-labelledby="booking-unavailable"
        >
          <h2 id="booking-unavailable">Session booking is unavailable</h2>
          <p role="status">
            We couldn’t load available sessions. You can still browse this
            coach’s profile and try again.
          </p>
          <Link
            className="button secondary"
            href={coachRedirectHref(path, {
              date: selection.date,
              session: query.session,
            })}
            prefetch={false}
          >
            Retry available sessions
          </Link>
        </section>
      ) : catalog?.enabled ? (
        <section
          id={selectedType ? undefined : "private-schedule"}
          tabIndex={selectedType ? undefined : -1}
          aria-label="Private session booking"
        >
          <TypeFirstBooking
            catalog={catalog}
            selectedDate={query.date}
            selectedTypeId={selectedTypeId}
            slug={slug}
            ownProfile={actor.actorProfileId === state.coach.profileId}
            referenceTime={state.databaseTime}
            returnTo={path}
          />
        </section>
      ) : (
        <CoachMarketplace
          key={`${slug}:${selection.date}:${actor.subject + actor.actorIdentity}`}
          coachProfileId={state.coach.profileId}
          coachDisplayName={state.coach.displayName}
          coachSlug={state.coach.slug}
          publicPath={state.coach.publicPath}
          schedulePath={schedulePath}
          slots={state.slots}
          actor={actor}
          referenceTime={state.databaseTime}
          selectedDate={query.date}
        />
      )}
    </PrivateScheduleAccess>
  );
  return {
    status: "ready" as const,
    props: {
      state: { ...state, website, slots: [] },
      catalog: catalog ?? null,
      groups,
      gymSchedule,
      media,
      appointmentCovers,
      memberCount,
      community:
        community && community.status !== "owner" ? (
          <CoachCommunity
            key={
              community.status === "ready"
                ? `${community.scope}:${community.revision}:${community.followRevision}`
                : community.status
            }
            slug={slug}
            pathname={path}
            initial={community}
          />
        ) : null,
      origin: publicWebsiteOrigin(),
      ownProfile:
        actor.status === "authorized" &&
        actor.actorProfileId === state.coach.profileId,
      marketplace: selectedType ? (
        <ActivityDetail
          sectionId="private-schedule"
          backHref="#services"
          backLabel="All sessions"
          title={selectedType.name}
          category={`Private training · ${selectedType.durationMinutes} min`}
          media={
            <ActivityPhotoGallery
              key={selectedType.id}
              title={selectedType.name}
              media={selectedPhotos}
              fallback={DEFAULT_APPOINTMENT_COVER}
            />
          }
        >
          {privateSchedule}
        </ActivityDetail>
      ) : (
        privateSchedule
      ),
    },
  };
}

export async function PublicCoachPage({
  slug,
  searchParams,
}: {
  slug: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const presentation = await loadCoachPagePresentation(
    slug,
    await searchParams,
  );
  if (presentation.status !== "ready" || !presentation.props) {
    if (presentation.status === "not-found") notFound();
    return <CoachProfileUnavailable />;
  }
  return <PublicCoachWebsite {...presentation.props} />;
}
