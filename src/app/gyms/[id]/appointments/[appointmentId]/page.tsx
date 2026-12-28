import Link from "next/link";
import { ActivityDetail } from "@/features/activities/activity-detail";
import { ActivityPhotoGallery } from "@/features/event-photos/gallery";
import { DEFAULT_APPOINTMENT_COVER } from "@/features/session-types/activity-cover";
import { visibleEventPhotos } from "@/server/group-sessions/event-photo-service";
import { notFound } from "next/navigation";
import { gymCommunityPath } from "@/domain/gym-community";
import { gymAppointmentPath, gymStartingRate } from "@/domain/gym-workspace";
import { coachProfileHref } from "@/domain/coach-public-url";
import { publicGymActivities } from "@/server/communities/gym-workspace-service";
import "@/features/communities/gym-workspace.css";

export const metadata = { title: "Gym appointment" };
export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; appointmentId: string }>;
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  const [{ id, appointmentId }, { date }] = await Promise.all([
    params,
    searchParams,
  ]);
  const result = await publicGymActivities(id);
  if (result.status === "unavailable")
    return (
      <section className="protected-access-state" role="alert">
        <h1>Appointment unavailable</h1>
        <p>We couldn’t verify this appointment.</p>
        <Link href={gymCommunityPath(id)}>Back to gym</Link>
      </section>
    );
  if (result.status !== "ready") notFound();
  const appointment = result.activities.appointments.find(
    (item) => item.id === appointmentId,
  );
  if (!appointment) notFound();
  const photos = await visibleEventPhotos({
    eventId: appointmentId,
    gymId: id,
    appointment: "linked",
  });
  return (
    <ActivityDetail
      backHref={gymCommunityPath(id)}
      backLabel="Back to gym"
      title={appointment.name}
      category="Private training"
      media={
        <ActivityPhotoGallery
          key={appointmentId}
          title={appointment.name}
          media={photos}
          fallback={DEFAULT_APPOINTMENT_COVER}
        />
      }
    >
      {appointment.description && <p>{appointment.description}</p>}
      <section aria-labelledby="gym-coaches-heading">
        <h2 id="gym-coaches-heading">Choose who to train with</h2>
        <ul className="gym-listing-rows">
          {appointment.offers.map((offer) => {
            const rate = gymStartingRate(offer);
            return (
              <li className="gym-listing-row" key={offer.memberId}>
                <div className="gym-listing-row-details">
                  <Link href={coachProfileHref({ slug: offer.coachSlug })}>
                    <strong>{offer.coachName}</strong>
                  </Link>
                  <small>
                    {offer.typeName} · {offer.durationMinutes} min
                    {rate ? ` · ${rate.label}` : ""}
                  </small>
                </div>
                <Link
                  className="gym-action primary"
                  href={gymAppointmentPath(
                    id,
                    appointmentId,
                    offer.memberId,
                    date,
                  )}
                  aria-label={`View times with ${offer.coachName}`}
                >
                  View times
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </ActivityDetail>
  );
}
