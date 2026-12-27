import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, Clock, CreditCard } from "lucide-react";
import { supabasePublicConfig } from "@/auth/config";
import { gymCommunityPath } from "@/domain/gym-community";
import { gymClassPath } from "@/domain/gym-workspace";
import "@/features/activities/public-activity-list.css";
import { PublicActivityList } from "@/features/activities/public-activity-list";
import { PublicWebsiteShare } from "@/features/coaches/website/public-website-controls";
import { GymClassSchedule } from "@/features/communities/gym-class-schedule";
import { GymProfileEngagement } from "@/app/gym-workspace/engagement-ui";
import {
  GymIdentity,
  GymListingCard,
} from "@/features/communities/gym-listing";
import { publicGymCommunity } from "@/server/communities/gym-service";
import {
  publicGymActivities,
  publicGymCommunityCover,
} from "@/server/communities/gym-workspace-service";
import "@/features/communities/gym-workspace.css";

export const metadata = { title: "Gym community" };
export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    date?: string | string[];
    classes?: string | string[];
  }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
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
  const path = gymCommunityPath(id);
  const siteUrl = supabasePublicConfig()?.siteUrl;
  const schedule = await publicGymActivities(gym.id);
  if (schedule.status === "not-found") notFound();
  const cover =
    schedule.status === "ready"
      ? await publicGymCommunityCover(gym.id, schedule.activities)
      : null;
  return (
    <article className="gym-listing-page">
      <Link className="gym-back-link" href="/explore/communities?host=gym">
        ← Browse gym communities
      </Link>
      <GymIdentity gym={gym} cover={cover} />
      <nav
        className="gym-actions gym-profile-actions"
        aria-label="Gym profile actions"
      >
        <a className="gym-action primary" href="#gym-classes">
          <CalendarDays size={17} aria-hidden="true" /> View schedule
        </a>
        <a
          className="gym-action"
          href={
            schedule.status === "unavailable"
              ? "#gym-classes"
              : "#gym-appointments"
          }
        >
          <Clock size={17} aria-hidden="true" /> Appointments
        </a>
        <GymProfileEngagement id={gym.id} />
        <a className="gym-action" href="#membership">
          <CreditCard size={17} aria-hidden="true" /> Memberships
        </a>
        <PublicWebsiteShare
          url={siteUrl ? new URL(path, siteUrl).href : null}
          path={path}
          title={gym.name}
          description={gym.description}
        />
      </nav>
      {schedule.status === "unavailable" ? (
        <p id="gym-classes" role="status" tabIndex={-1}>
          We couldn’t verify this gym’s schedule, events or appointments.{" "}
          <Link href={gymCommunityPath(gym.id)}>Try again</Link>.
        </p>
      ) : (
        <>
          <GymClassSchedule
            gymId={gym.id}
            gymName={gym.name}
            classes={schedule.activities.classes}
            date={query.date}
            showAll={query.classes === "all"}
          />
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
          <section aria-labelledby="gym-events">
            <h2 id="gym-events">Events</h2>
            {schedule.activities.events?.length ? (
              <PublicActivityList
                items={schedule.activities.events.map((event) => ({
                  href: gymClassPath(gym.id, event.id),
                  title: event.name,
                  startsAt: event.startsAt,
                  priceCents: event.amountCents,
                }))}
              />
            ) : (
              <p>No upcoming events.</p>
            )}
          </section>
        </>
      )}
      <section id="membership" className="gym-profile-memberships">
        <h2>Memberships</h2>
        <p>Gym membership plans are coming soon.</p>
      </section>
    </article>
  );
}
