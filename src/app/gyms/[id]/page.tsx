import Link from "next/link";
import { notFound } from "next/navigation";
import { gymCommunityPath } from "@/domain/gym-community";
import {
  GymClassRow,
  GymIdentity,
  GymListingCard,
} from "@/features/communities/gym-listing";
import { publicGymCommunity } from "@/server/communities/gym-service";
import { publicGymActivities } from "@/server/communities/gym-workspace-service";
import "@/features/communities/gym-workspace.css";

export const metadata = { title: "Gym community" };
export const dynamic = "force-dynamic";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await publicGymCommunity(id);
  if (result.status === "not-found") notFound();
  if (result.status === "unavailable")
    return (
      <section className="protected-access-state" role="alert">
        <h1>Gym profile unavailable</h1>
        <p>We couldn’t verify this profile right now.</p>
        <Link href="/explore/communities?host=gym">Browse gym communities</Link>
      </section>
    );
  const gym = result.gym;
  const schedule = await publicGymActivities(gym.id);
  if (schedule.status === "not-found") notFound();
  return (
    <article className="gym-listing-page">
      <Link className="gym-back-link" href="/explore/communities?host=gym">
        ← Browse gym communities
      </Link>
      <GymIdentity gym={gym} />
      {schedule.status === "unavailable" ? (
        <p role="status">
          We couldn’t verify the class schedule and private appointments.{" "}
          <Link href={gymCommunityPath(gym.id)}>Try again</Link>.
        </p>
      ) : (
        <>
          <nav
            className="gym-actions gym-listing-nav"
            aria-label="Gym page sections"
          >
            <a className="gym-action" href="#gym-classes">
              Classes
            </a>
            <a className="gym-action" href="#gym-appointments">
              Appointments
            </a>
          </nav>
          <section aria-labelledby="gym-classes">
            <h2 id="gym-classes" tabIndex={-1}>
              Classes
            </h2>
            {schedule.activities.classes.length ? (
              <ul className="gym-listing-rows">
                {schedule.activities.classes.map((item) => (
                  <li className="gym-listing-row" key={item.id}>
                    <GymClassRow item={item} />
                  </li>
                ))}
              </ul>
            ) : (
              <p>No upcoming classes.</p>
            )}
          </section>
          <section aria-labelledby="gym-appointments">
            <h2 id="gym-appointments" tabIndex={-1}>
              Appointments
            </h2>
            {schedule.activities.appointments.length ? (
              <div className="gym-listing-cards">
                {schedule.activities.appointments.map((item) => (
                  <GymListingCard
                    key={item.id}
                    name={item.name}
                    description={item.description}
                    offers={item.offers}
                    href={`${gymCommunityPath(gym.id)}/appointments/${item.id}`}
                  />
                ))}
              </div>
            ) : (
              <p>No private appointments listed.</p>
            )}
          </section>
        </>
      )}
    </article>
  );
}
