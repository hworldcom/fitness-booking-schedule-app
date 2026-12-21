import Link from "next/link";
import { MapPin } from "lucide-react";
import type { PublicGymCommunity } from "@/domain/gym-community";
import {
  GYM_TIME_ZONE,
  gymMoney,
  gymStartingRate,
  type GymClass,
  type GymOffer,
} from "@/domain/gym-workspace";

export function GymIdentity({ gym }: { gym: PublicGymCommunity }) {
  const initials = gym.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
  return (
    <header className="gym-listing-identity">
      <div className="gym-listing-cover" aria-hidden="true" />
      <div className="gym-listing-heading">
        <span className="gym-listing-logo" aria-hidden="true">
          {initials}
        </span>
        <h1>{gym.name}</h1>
        <p>
          <MapPin size={16} aria-hidden="true" /> {gym.locationLabel}
        </p>
        <ul aria-label="Training categories">
          {gym.disciplines.map((discipline) => (
            <li key={discipline}>{discipline}</li>
          ))}
        </ul>
        <p>{gym.description}</p>
      </div>
    </header>
  );
}

export function GymListingCard({
  name,
  description,
  offers,
  href,
}: {
  name: string;
  description: string;
  offers: readonly GymOffer[];
  href?: string;
}) {
  const rate = offers.flatMap((offer) => {
    const starting = gymStartingRate(offer);
    return starting ? [starting.amountCents] : [];
  });
  return (
    <article className="gym-listing-card">
      <div className="gym-listing-card-cover">
        <span>Appointment</span>
      </div>
      <div className="gym-listing-card-body">
        <h3>{name || "Appointment name"}</h3>
        {description && <p>{description}</p>}
        <p>
          {offers.length
            ? `${offers.length} ${offers.length === 1 ? "coach" : "coaches"}`
            : "Select coaches to feature"}
          {rate.length > 0 && (
            <> · Starting rates from {gymMoney(Math.min(...rate))}</>
          )}
        </p>
        {href && (
          <Link className="gym-action primary" href={href}>
            Choose a coach
          </Link>
        )}
      </div>
    </article>
  );
}

const gymClassDay = new Intl.DateTimeFormat("en-GB", {
  timeZone: GYM_TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});
const gymClassTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: GYM_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
});

export function GymClassRow({ item }: { item: GymClass }) {
  return (
    <>
      <time className="gym-class-date" dateTime={item.startsAt}>
        {gymClassDay.format(new Date(item.startsAt))}
      </time>
      <span className="gym-listing-row-details">
        <strong>{item.name}</strong>
        <small>
          {gymClassTime.format(new Date(item.startsAt))} ·{" "}
          {item.durationMinutes} min · {item.instructor}
        </small>
      </span>
      <strong>{item.amountCents ? gymMoney(item.amountCents) : "Free"}</strong>
    </>
  );
}
