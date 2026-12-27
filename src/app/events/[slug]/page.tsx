import { randomUUID } from "node:crypto";
import { CalendarDays, MapPin } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import {
  isCoachGroupClass,
  parseGroupSessionResult,
} from "@/domain/group-sessions";
import {
  ActivityCommunity,
  ActivityDetail,
} from "@/features/activities/activity-detail";
import {
  eventDate,
  eventHref,
  eventIssueMessage,
  unavailableJoinReason,
} from "@/features/events/event-contract";
import { eventIdFromSlug } from "@/events/parsers";
import {
  EventStatus,
  EventTerms,
  EventsUnavailable,
} from "@/features/events/event-ui";
import { ActivityPhotoGallery } from "@/features/event-photos/gallery";
import { DEFAULT_EVENT_COVER } from "@/features/session-types/activity-cover";
import { visibleEventPhotos } from "@/server/group-sessions/event-photo-service";
import { ParticipationForm } from "@/features/events/participation-form";
import { EventSeriesSchedule } from "@/features/events/series-schedule";
import { athleteEventDetail } from "@/server/group-sessions/athlete-service";
import { publicEventPresentations } from "@/server/group-sessions/banner-service";
import {
  publicGroupSeriesDates,
  publicGroupSessions,
} from "@/server/group-sessions/service";
import "@/features/events/events.css";

export const metadata: Metadata = { title: "Group session" };
export const dynamic = "force-dynamic";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ issue?: string | string[] }>;
}) {
  const { slug } = await params;
  const issue = eventIssueMessage((await searchParams).issue);
  const id = eventIdFromSlug(slug);
  if (!id) notFound();
  const [publicState, viewer] = await Promise.all([
    publicGroupSessions({ action: "detail", args: { slug } }, true),
    athleteEventDetail(id),
  ]);
  const publicSession =
    publicState.status === "ready"
      ? parseGroupSessionResult("public-detail", publicState.value).session
      : null;
  const privateDetail = viewer.status === "ready" ? viewer.value : null;
  const session = privateDetail?.session ?? publicSession;
  if (!session) {
    if (publicState.status === "unavailable" || viewer.status === "unavailable")
      return (
        <div className="events-page">
          <EventsUnavailable href={`/events/${slug}`} />
        </div>
      );
    notFound();
  }
  if (session.status === "draft") notFound();
  const href = eventHref(session);
  const isClass = isCoachGroupClass(session);
  const canJoin = session.canJoin;
  const [presentations, dates, photos] = await Promise.all([
    publicSession && publicSession.audience !== "community"
      ? publicEventPresentations(session.seriesId && session.seriesId !== session.id
          ? [session.id, session.seriesId]
          : [session.id], "hero")
      : null,
    publicSession?.seriesId
      ? publicGroupSeriesDates(
          publicSession.slug,
          publicSession.audience === "community",
        )
      : null,
    visibleEventPhotos({ eventId: session.id }, session.audience === "community" ? "community" : "public"),
  ]);
  const media =
    presentations?.status === "ready"
      ? presentations.presentations.get(session.id)
      : null;
  const seriesCover = presentations?.status === "ready" && session.seriesId
    ? presentations.presentations.get(session.seriesId)?.eventBanner
    : null;
  return (
    <ActivityDetail
      backHref="/explore"
      backLabel="Classes & events"
      title={session.title}
      category={`${isClass ? "Group class" : "Event"} · ${session.discipline}${session.audience === "community" ? " · Community" : ""}`}
      status={<EventStatus session={session} />}
      media={
        <ActivityPhotoGallery
          key={session.id}
          title={session.title}
          media={photos}
          cover={
            media?.eventBanner ??
            photos?.photos.find(({ slot }) => slot === 0)?.image ??
            seriesCover
          }
          alternateCover={isClass ? media?.coachBanner : null}
          fallback={isClass ? null : DEFAULT_EVENT_COVER}
        />
      }
    >
      {issue && (
        <section className="event-action-result" role="alert">
          <p>{issue}</p>
          <a href={href}>Reload current session status</a>
        </section>
      )}
      <div className="activity-detail-venue">
        <MapPin size={19} aria-hidden="true" />
        <span>
          <strong>{session.venue.name}</strong>
          <small>{session.venue.label}</small>
        </span>
      </div>
      <section className="activity-reservation" aria-label="Your registration">
        {dates?.status === "ready" && (
          <EventSeriesSchedule current={session} dates={dates.dates} />
        )}
        {dates?.status === "unavailable" && (
          <p role="status">
            Other class dates are temporarily unavailable.{" "}
            <a href={href}>Try again</a>
          </p>
        )}
        <div className="activity-reservation-date">
          <CalendarDays size={18} aria-hidden="true" />
          <time dateTime={session.startsAt}>{eventDate(session.startsAt)}</time>
          <small>Berlin time</small>
        </div>
        {viewer.status === "ready" && privateDetail ? (
          <ParticipationForm
            session={session}
            registration={privateDetail.registration}
            scope={viewer.scope}
            joinId={randomUUID()}
          />
        ) : viewer.status === "signed-out" || viewer.status === "preview" ? (
          <>
            <h2>{canJoin ? "Join the training" : "Registration closed"}</h2>
            {canJoin ? (
              <>
                <p>
                  Sign in to reserve one seat. Signing in alone does not join
                  this session.
                </p>
                <Link className="button dark" href={signInHref(href)}>
                  Sign in to join
                </Link>
              </>
            ) : (
              <p>{unavailableJoinReason(session)}</p>
            )}
          </>
        ) : (
          <>
            <h2>Registration unavailable</h2>
            <p>
              MovX could not verify your registration permissions. No join
              action is available until your account and session status can be
              checked.
            </p>
            <a href={href} className="button secondary">
              Refresh session status
            </a>
          </>
        )}
      </section>
      <section className="activity-about" aria-label="Session details">
        <h2>{isClass ? "About this class" : "About this event"}</h2>
        <p className="event-description">
          {session.description || "The coach has not added a description."}
        </p>
        <EventTerms session={session} />
        <p className="events-footnote">
          Published session details are fixed. For paid sessions, the coach
          collects at the venue; MovX does not collect or verify payment. Ended
          is a time-based label, not proof of attendance.
        </p>
      </section>
      <ActivityCommunity
        href={
          publicSession
            ? (media?.coachHref ?? `/coaches/${session.coach.slug}`)
            : undefined
        }
        name={session.coach.name}
        portrait={media?.portraitUrl}
        label={
          session.coach.trustKind === "verified"
            ? "Verified coach"
            : session.coach.trustKind === "demo"
              ? "Demo coach"
              : "Coach"
        }
      />
      <p className="events-footnote">
        Check your session status in MovX before travelling. Notifications and
        reminders are not provided.
      </p>
    </ActivityDetail>
  );
}
