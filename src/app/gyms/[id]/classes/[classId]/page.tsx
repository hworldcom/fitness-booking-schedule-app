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
import { MembershipDirectoryAccess } from "@/features/communities/directory-access";
import { GymSaveForm } from "@/features/communities/gym-workspace-forms";
import { uatGymDemoMedia } from "@/server/communities/uat-gym-demo-media";
import { gymClassBooking } from "@/server/communities/gym-workspace-service";
import { changeGymClassReservationAction } from "./actions";
import "@/features/communities/gym-workspace.css";

export const metadata = { title: "Gym class" };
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
        <h1>Gym class unavailable</h1>
        <p>We couldn’t verify the class or your reservation right now.</p>
        <Link href={href} className="gym-action">
          Try again
        </Link>
      </section>
    );
  }
  const item =
    result.status === "authorized" ? result.value.detail : result.detail;
  const classCover = uatGymDemoMedia(id)?.classes.get(classId);
  const reservation = item.reservation;
  const hasSpots = item.isPublic && item.spotsLeft > 0;
  const canReserve =
    hasSpots && item.canReserve && reservation?.status !== "reserved";
  const formIntent = item.canCancel ? "cancel" : "reserve";
  const feeDueAtGym = item.amountCents > 0 && (item.isPublic || item.canCancel);
  const content = (
    <article className="gym-listing-page gym-reservation-page">
      <Link
        className="gym-back-link"
        href={item.isPublic ? gymCommunityPath(id) : "/sessions/groups"}
      >
        {item.isPublic ? "← Back to gym" : "← Back to group bookings"}
      </Link>
      <h1>{item.name}</h1>
      <div className="gym-reservation-layout">
        <aside
          className="gym-reservation-summary"
          aria-labelledby="gym-reservation-summary"
        >
          <h2 id="gym-reservation-summary">Class summary</h2>
          {classCover && (
            <div
              className="gym-reservation-cover"
              style={{ backgroundImage: `url(${classCover})` }}
              aria-hidden="true"
            />
          )}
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
              <dt>{feeDueAtGym ? "Due at the gym" : "Class fee"}</dt>
              <dd>{item.amountCents ? gymMoney(item.amountCents) : "Free"}</dd>
            </div>
          </dl>
        </aside>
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
              {gymReservationLabel(reservation.status)}
            </p>
          )}
          {item.isPublic && reservation?.status !== "reserved" && (
            <p>
              {hasSpots
                ? `${item.spotsLeft} ${item.spotsLeft === 1 ? "spot" : "spots"} left`
                : "Class full"}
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
      </div>
    </article>
  );
  return result.status === "authorized" ? (
    <MembershipDirectoryAccess
      subject={result.actor.authUserId}
      actorIdentity={result.value.actorIdentity}
      href={href}
      label="class"
    >
      {content}
    </MembershipDirectoryAccess>
  ) : (
    content
  );
}
