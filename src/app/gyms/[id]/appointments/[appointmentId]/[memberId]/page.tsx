import Link from "next/link";
import { notFound } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { gymCommunityPath } from "@/domain/gym-community";
import { gymAppointmentPath } from "@/domain/gym-workspace";
import { TypeFirstBooking } from "@/features/session-types/public-booking";
import { withAuthorizedActor } from "@/server/authorization/service";
import { publicWebsiteProfile } from "@/server/coaches/public-website-page";
import { publicSessionCatalog } from "@/server/coaches/typed-session-service";
import { publicGymActivities } from "@/server/communities/gym-workspace-service";
import "@/features/communities/gym-workspace.css";

export const metadata = { title: "Gym appointment times" };
export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; appointmentId: string; memberId: string }>;
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  const [{ id, appointmentId, memberId }, query] = await Promise.all([
    params,
    searchParams,
  ]);
  const result = await publicGymActivities(id);
  const appointmentPath = gymAppointmentPath(
    id,
    appointmentId,
    undefined,
    query.date,
  );
  if (result.status === "unavailable")
    return (
      <section className="protected-access-state" role="alert">
        <h1>Appointment times unavailable</h1>
        <Link href={gymCommunityPath(id)}>Back to gym</Link>
      </section>
    );
  if (result.status !== "ready") notFound();
  const appointment = result.activities.appointments.find(
    (item) => item.id === appointmentId,
  );
  const offer = appointment?.offers.find((item) => item.memberId === memberId);
  if (!appointment || !offer) notFound();
  const returnTo = gymAppointmentPath(id, appointmentId, memberId, query.date);
  const actor = await withAuthorizedActor(
    async (_tx, verified) => verified.profileId,
  );
  let booking = null;
  if (actor.status === "authorized") {
    const [catalog, coach] = await Promise.all([
      publicSessionCatalog(offer.coachSlug).catch(() => null),
      publicWebsiteProfile(offer.coachSlug).catch(() => null),
    ]);
    const types = catalog?.types.filter(
      (type) =>
        type.id === offer.typeId &&
        type.bookable &&
        !type.archived &&
        type.format === "private" &&
        (!type.defaultLocationId ||
          type.defaultLocationId === offer.locationId),
    );
    const locations = catalog?.locations.filter(
      (location) => location.id === offer.locationId,
    );
    if (
      catalog?.enabled &&
      types?.length === 1 &&
      locations?.length === 1 &&
      coach?.status === "ready"
    ) {
      booking = (
        <TypeFirstBooking
          catalog={{ enabled: true, types, locations }}
          slug={offer.coachSlug}
          ownProfile={actor.value === coach.coach.profileId}
          referenceTime={coach.databaseTime}
          selectedDate={query.date}
          returnTo={returnTo}
        />
      );
    }
  }
  return (
    <article className="gym-listing-page">
      <Link className="gym-back-link" href={appointmentPath}>
        ← Choose another coach
      </Link>
      <h1>{appointment.name}</h1>
      <p>
        {offer.coachName} · {offer.typeName} · {offer.durationMinutes} min
      </p>
      {actor.status === "signed-out" || actor.status === "preview" ? (
        <section className="gym-workspace-card">
          <h2>Sign in to see available times</h2>
          <Link className="gym-action primary" href={signInHref(returnTo)}>
            Sign in
          </Link>
        </section>
      ) : (
        (booking ?? (
          <section className="gym-workspace-card" role="status">
            <h2>We couldn’t verify available times</h2>
            <Link className="gym-action" href={returnTo}>
              Try again
            </Link>
          </section>
        ))
      )}
    </article>
  );
}
