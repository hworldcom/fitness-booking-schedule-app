import Link from "next/link";
import { MapPin } from "lucide-react";
import { profileInitials } from "@/auth/profile-presentation";
import { Avatar } from "@/components/ui";
import { coachProfileHref } from "@/domain/coach-public-url";
import type { PublicGymCommunity } from "@/domain/gym-community";
import {
  GYM_TIME_ZONE,
  gymClassPath,
  gymMoney,
  gymStartingRate,
  type GymClass,
  type GymOffer,
  type PublicGymClass,
} from "@/domain/gym-workspace";
import { GymCoachPreview } from "./gym-coach-preview";

export function GymIdentity({
  gym,
  media,
}: {
  gym: PublicGymCommunity;
  media?: { avatar: string; cover: string } | null;
}) {
  const initials = gym.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
  return (
    <header className="gym-listing-identity">
      <div
        className="gym-listing-cover"
        data-has-photo={media ? true : undefined}
        style={media ? { backgroundImage: `url(${media.cover})` } : undefined}
        aria-hidden="true"
      />
      <div className="gym-listing-heading">
        <span className="gym-listing-logo" aria-hidden="true">
          {media ? (
            <Avatar initials={initials} imageUrl={media.avatar} />
          ) : (
            initials
          )}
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
  const duration = offers[0]?.durationMinutes;
  const durationLabel =
    duration !== undefined &&
    offers.every((offer) => offer.durationMinutes === duration)
      ? `${duration} min`
      : null;
  const coachCount = offers.length
    ? `${offers.length} ${offers.length === 1 ? "coach" : "coaches"}`
    : "Select coaches to feature";
  if (href) {
    return (
      <article className="gym-listing-card gym-appointment-card">
        <div className="gym-listing-card-cover" aria-hidden="true" />
        <div className="gym-listing-card-body">
          <h3>{name}</h3>
          <p>
            {[
              durationLabel,
              rate.length
                ? `From ${gymMoney(Math.min(...rate))} per session`
                : coachCount,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <Link className="gym-appointment-link" href={href}>
            Choose a coach
          </Link>
        </div>
      </article>
    );
  }
  return (
    <article className="gym-listing-card">
      <div className="gym-listing-card-cover">
        <span>Appointment</span>
      </div>
      <div className="gym-listing-card-body">
        <h3>{name || "Appointment name"}</h3>
        {description && <p>{description}</p>}
        <p>
          {coachCount}
          {rate.length > 0 && (
            <> · Starting rates from {gymMoney(Math.min(...rate))}</>
          )}
        </p>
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

export function GymScheduleClassRow({
  item,
  gymId,
  gymName,
  showDate,
}: {
  item: PublicGymClass;
  gymId: string;
  gymName: string;
  showDate: boolean;
}) {
  const startsAt = new Date(item.startsAt);
  const day = gymClassDay.format(startsAt);
  const time = gymClassTime.format(startsAt);
  const coach = item.coach;
  const coachHref = coach ? coachProfileHref(coach) : null;
  const full = item.spotsLeft === 0;

  return (
    <li className="gym-schedule-row">
      <time className="gym-schedule-time" dateTime={item.startsAt}>
        {time}
        {showDate && <small>{day}</small>}
      </time>
      <div className="gym-schedule-class">
        <Link
          className="gym-schedule-class-link"
          href={gymClassPath(gymId, item.id)}
          prefetch={false}
          aria-label={`View ${item.name}, ${day} at ${time}${full ? ", class full" : ""}`}
        >
          {item.name}
        </Link>
        <div className="gym-schedule-meta">
          {item.durationMinutes} min ·{" "}
          {coach && coachHref ? (
            <GymCoachPreview
              coach={coach}
              instructor={item.instructor}
              gymName={gymName}
              href={coachHref}
            />
          ) : (
            item.instructor
          )}
        </div>
      </div>
      <div className="gym-schedule-price">
        <strong>
          {item.amountCents ? gymMoney(item.amountCents) : "Free"}
        </strong>
        {full && <small>Class full</small>}
      </div>
      {coach && coachHref && (
        <Link
          className="gym-schedule-coach-avatar"
          href={coachHref}
          prefetch={false}
          aria-label={`View profile for ${coach.displayName}`}
        >
          <Avatar
            initials={profileInitials(coach.displayName)}
            imageUrl={coach.portraitUrl}
            color="lavender"
          />
        </Link>
      )}
    </li>
  );
}

export function GymClassRow({ item }: { item: GymClass }) {
  const startsAt = new Date(item.startsAt);
  return (
    <>
      <time className="gym-class-date" dateTime={item.startsAt}>
        {gymClassDay.format(startsAt)}
      </time>
      <span className="gym-listing-row-details">
        <strong>{item.name}</strong>
        <small>
          {gymClassTime.format(startsAt)} · {item.durationMinutes} min ·{" "}
          {item.instructor}
        </small>
      </span>
      <strong>{item.amountCents ? gymMoney(item.amountCents) : "Free"}</strong>
    </>
  );
}
