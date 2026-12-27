import { randomUUID } from "node:crypto";
import { CalendarDays, MapPin, UserRound } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { gymCommunityPath } from "@/domain/gym-community";
import {
  gymClassPath,
  gymReservationLabel,
  GYM_TIME_ZONE,
  gymMoney,
} from "@/domain/gym-workspace";
import {
  ActivityCommunity,
  ActivityDetail,
} from "@/features/activities/activity-detail";
import { MembershipDirectoryAccess } from "@/features/communities/directory-access";
import { GymSaveForm } from "@/features/communities/gym-workspace-forms";
import { gymClassBooking } from "@/server/communities/gym-workspace-service";
import { EventCardCover } from "@/features/events/event-card-cover";
import { EventPhotoGallery } from "@/features/event-photos/gallery";
import { visibleEventPhotos } from "@/server/group-sessions/event-photo-service";
import { changeGymClassReservationAction } from "./actions";
import "@/features/communities/gym-workspace.css";

export const metadata = { title: "Gym reservation" };
export const dynamic = "force-dynamic";

const classTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "full",
  timeStyle: "short",
  timeZone: GYM_TIME_ZONE,
});

export default async function Page({
  params,
}: {
  params: Promise<{ id: string; classId: string }>;
}) {
  const { id, classId } = await params;
  const result = await gymClassBooking(id, classId);
  if (result.status === "not-found") notFound();
  const href = gymClassPath(id, classId);
  if (result.status === "unavailable") {
    return (
      <section className="protected-access-state">
        <h1>Gym activity unavailable</h1>
        <p>We couldn’t verify this activity or your reservation right now.</p>
        <Link href={href} className="gym-action">
          Try again
        </Link>
      </section>
    );
  }
  const item =
    result.status === "authorized" ? result.value.detail : result.detail;
  const isEvent = item.kind === "event";
  const photos = item.isPublic ? await visibleEventPhotos({ eventId: classId, gymId: id }) : null;
  const cover = photos?.photos.find(({ slot }) => slot === 0)?.image ?? null;
  const label = isEvent ? "Event" : "Class";
  const reservation = item.reservation;
  const hasSpots = item.isPublic && item.spotsLeft > 0;
  const canReserve =
    hasSpots && item.canReserve && reservation?.status !== "reserved";
  const formIntent = item.canCancel ? "cancel" : "reserve";
  const feeDueAtGym = item.amountCents > 0 && (item.isPublic || item.canCancel);
  const content = (
    <ActivityDetail
      backHref={item.isPublic ? gymCommunityPath(id) : "/sessions/groups"}
      backLabel={item.isPublic ? "Back to gym" : "Back to group bookings"}
      title={item.name}
      category={isEvent ? "Event" : "Group class"}
      media={(isEvent || cover) && (
        <EventCardCover
          event={cover}
          coach={null}
          useEventDefault={isEvent}
        />
      )}
    >
      <section
        className="gym-reservation-summary"
        aria-labelledby="gym-reservation-summary"
      >
        <h2 id="gym-reservation-summary">{label} summary</h2>
        {item.description && <p>{item.description}</p>}
        <EventPhotoGallery media={photos} />
        <dl>
          <div className="gym-reservation-fact">
            <CalendarDays size={20} aria-hidden="true" />
            <div>
              <dt>Date and time</dt>
              <dd>
                <time dateTime={item.startsAt}>
                  {classTime.format(new Date(item.startsAt))}
                </time>
                <small>{item.durationMinutes} min · Berlin time</small>
              </dd>
            </div>
          </div>
          <div className="gym-reservation-fact">
            <MapPin size={20} aria-hidden="true" />
            <div>
              <dt>Location</dt>
              <dd>
                {item.gymName}
                <small>{item.location}</small>
              </dd>
            </div>
          </div>
          <div className="gym-reservation-fact">
            <UserRound size={20} aria-hidden="true" />
            <div>
              <dt>Instructor</dt>
              <dd>{item.instructor}</dd>
            </div>
          </div>
          <div className="gym-reservation-fee">
            <dt>{feeDueAtGym ? "Due at the gym" : `${label} fee`}</dt>
            <dd>{item.amountCents ? gymMoney(item.amountCents) : "Free"}</dd>
          </div>
        </dl>
      </section>
      <section
        className="gym-workspace-card gym-reservation-panel"
        aria-labelledby="gym-reservation-heading"
      >
        <h2 id="gym-reservation-heading">Reservation</h2>
        {reservation && (
          <p
            className="gym-reservation-status"
            data-status={reservation.status}
            role="status"
          >
            {gymReservationLabel(reservation.status, item.kind)}
          </p>
        )}
        {item.isPublic && reservation?.status !== "reserved" && (
          <p>
            {hasSpots
              ? `${item.spotsLeft} ${item.spotsLeft === 1 ? "spot" : "spots"} left`
              : `${label} full`}
          </p>
        )}
        {result.status === "public" && hasSpots && result.signIn && (
          <Link
            className="gym-action primary"
            href={signInHref(href)}
            prefetch={false}
          >
            Sign in to reserve
          </Link>
        )}
        {result.status === "public" && hasSpots && !result.signIn && (
          <p>Use a verified member account to reserve a spot.</p>
        )}
        {result.status === "authorized" && (item.canCancel || canReserve) && (
          <GymSaveForm
            key={`${item.revision}:${reservation?.id ?? "none"}:${reservation?.status ?? "none"}`}
            operation={formIntent}
            save={changeGymClassReservationAction.bind(
              null,
              result.value.scope,
              id,
              classId,
              item.canCancel && reservation ? reservation.id : randomUUID(),
              formIntent,
              item.revision,
              reservation?.id ?? null,
            )}
          >
            <button
              className={item.canCancel ? "gym-action" : "gym-action primary"}
              type="submit"
            >
              {item.canCancel ? "Cancel my spot" : "Reserve a spot"}
            </button>
          </GymSaveForm>
        )}
      </section>
      <ActivityCommunity
        href={item.isPublic ? gymCommunityPath(id) : undefined}
        name={item.gymName}
        label={item.location}
      />
    </ActivityDetail>
  );
  return result.status === "authorized" ? (
    <MembershipDirectoryAccess
      subject={result.actor.authUserId}
      actorIdentity={result.value.actorIdentity}
      href={href}
      label={label.toLowerCase()}
    >
      {content}
    </MembershipDirectoryAccess>
  ) : (
    content
  );
}
