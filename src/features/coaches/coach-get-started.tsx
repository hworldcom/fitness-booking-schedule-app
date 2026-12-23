import Link from "next/link";
import {
  ArrowUpRight,
  CalendarArrowUp,
  CalendarCheck2,
  CalendarDays,
  Check,
  ClipboardList,
  CreditCard,
  Layers,
  Mail,
  Tag,
  Tickets,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { accountSectionHref } from "@/account/sections";
import { BOOKING_SITE_IMPORT_HREF } from "@/domain/booking-site-import";
import { coachProfileHref } from "@/domain/coach-public-url";
import type {
  CoachProjection,
  OwnedCoachAvailabilityRule,
} from "@/domain/coaches";
import type { FirstSessionProgress } from "@/domain/coach-workspace";
import { BookingSiteFirstSession } from "@/components/booking-site-first-session";
import "./coach-get-started.css";

type GuideAction = {
  title: string;
  description: string;
  href: string;
  Icon: LucideIcon;
};

const upcomingFeatures = [
  {
    title: "Promo codes",
    description: "Offer discounts on bookings with a shareable code.",
    Icon: Tag,
  },
  {
    title: "Email and SMS campaigns",
    description: "Send news, offers, and updates to your athletes.",
    Icon: Mail,
  },
  {
    title: "Class packs",
    description: "Bundle multiple classes into one purchase.",
    Icon: Tickets,
  },
  {
    title: "Stripe integration",
    description: "Accept online payments for your bookings.",
    Icon: CreditCard,
  },
];

function GuideActions({ actions }: { actions: GuideAction[] }) {
  return (
    <ul className="coach-guide-action-list">
      {actions.map(({ title, description, href, Icon }) => (
        <li key={href}>
          <Link href={href}>
            <span className="coach-guide-action-icon">
              <Icon size={20} aria-hidden="true" />
            </span>
            <span className="coach-guide-action-text">
              <strong>{title}</strong>
              <span>{description}</span>
            </span>
            <ArrowUpRight size={17} aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function CoachGetStarted({
  coach,
  rules,
  firstSession,
  ownerDisplayName,
}: {
  coach: CoachProjection | null;
  rules: readonly OwnedCoachAvailabilityRule[];
  firstSession: FirstSessionProgress;
  ownerDisplayName: string;
}) {
  const activeLocations = new Set(
    coach?.locations
      .filter(({ status }) => status === "active")
      .map(({ id }) => id),
  );
  const hasWorkingHours = rules.some(({ locationId }) =>
    activeLocations.has(locationId),
  );
  const bookingSiteCreated = Boolean(
    coach?.displayName.trim() &&
    coach.portraitUrl &&
    coach.location.confirmedAt,
  );
  const bookingSitePrerequisite = "Create your booking site first.";
  const publicHref =
    coach?.visibility === "visible" ? coachProfileHref(coach) : null;
  const bookingSiteHref = publicHref ?? "/profile/coach";
  const availabilityHref = "/coach?view=schedule&section=availability";
  const steps = [
    {
      title: "Create your booking site",
      description:
        "Add your name, logo and location so people can find and book you.",
      complete: bookingSiteCreated,
      href: BOOKING_SITE_IMPORT_HREF,
      action: "Create booking site",
    },
    {
      title: "Create your first session",
      description: "Set up a private session or event.",
      complete: firstSession === "complete",
      unavailable: firstSession === "unavailable",
      showSessionChooser: bookingSiteCreated,
      prerequisite: bookingSitePrerequisite,
    },
    {
      title: "Set your working hours",
      description:
        "Choose when and where you’re available for private sessions.",
      complete: hasWorkingHours,
      href:
        bookingSiteCreated && activeLocations.size ? availabilityHref : null,
      action: "Edit availability",
      prerequisite: bookingSiteCreated
        ? "Add a training location first."
        : bookingSitePrerequisite,
    },
  ];
  const completed = steps.filter(({ complete }) => complete).length;
  const remaining = steps.length - completed;
  const nextStep = steps.find(({ complete }) => !complete);
  const nextActions: GuideAction[] = [
    {
      title: "Add an external athlete",
      description: "Keep track of clients who haven’t joined MovX yet.",
      href: "/coach/athletes/external",
      Icon: UsersRound,
    },
  ];
  if (activeLocations.size) {
    nextActions.push({
      title: "Schedule a client",
      description: "Put a private session on the calendar for a client.",
      href: "/coach/bookings/new",
      Icon: CalendarCheck2,
    });
  }
  if (publicHref) {
    nextActions.push({
      title: "Review booking requests",
      description: "Check the times athletes have asked to book.",
      href: "/coach?view=bookings&section=requests",
      Icon: ClipboardList,
    });
  }
  const recommendations: GuideAction[] = [];
  if (coach) {
    recommendations.push({
      title: "Session types",
      description: "Set up your private training options and durations.",
      href: "/coach/session-types",
      Icon: Layers,
    });
    if (activeLocations.size && coach.disciplines.length) {
      recommendations.push({
        title: "Events",
        description: "Create a workshop or meetup that athletes can join.",
        href: "/coach/events/new?kind=event",
        Icon: CalendarDays,
      });
    }
  }
  recommendations.push({
    title: "Google Calendar",
    description:
      "Set up syncing for confirmed bookings in your account settings.",
    href: accountSectionHref("connected-calendars"),
    Icon: CalendarArrowUp,
  });

  return (
    <div className="coach-guide">
      <header className="coach-guide-welcome">
        <h1>Welcome, {ownerDisplayName}</h1>
        <Link className="coach-guide-site-link" href={bookingSiteHref}>
          My booking site <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </header>
      <section
        className="coach-guide-setup"
        aria-labelledby="coach-setup-title"
      >
        <div className="coach-guide-intro">
          <div>
            <h2 id="coach-setup-title">Let’s get started</h2>
            <p>
              {remaining
                ? `You’re ${remaining} ${remaining === 1 ? "step" : "steps"} away from getting your coaching page ready for bookings.`
                : "You’ve completed your booking setup."}
            </p>
          </div>
          <div className="coach-guide-progress">
            <p>
              {completed} of {steps.length} completed
            </p>
            <progress
              aria-label="Coach setup progress"
              max={steps.length}
              value={completed}
            />
          </div>
        </div>
        <ol className="coach-guide-steps">
          {steps.map((step, index) => {
            const actionClass = `coach-guide-step-link${step === nextStep ? " coach-guide-step-link-next" : ""}`;
            return (
              <li
                key={step.title}
                className="coach-guide-step"
                data-complete={step.complete}
              >
                <span className="coach-guide-step-number" aria-hidden="true">
                  {step.complete ? <Check size={18} /> : index + 1}
                </span>
                <div className="coach-guide-step-text">
                  <h3>{step.title}</h3>
                  <p>{step.description}</p>
                  {step.complete && <span>Completed</span>}
                  {step.unavailable && (
                    <p>Session progress is temporarily unavailable.</p>
                  )}
                </div>
                {step.showSessionChooser ? (
                  <BookingSiteFirstSession summaryClassName={actionClass} />
                ) : step.href ? (
                  <Link className={actionClass} href={step.href}>
                    {step.action} <ArrowUpRight size={16} aria-hidden="true" />
                  </Link>
                ) : (
                  <p className="coach-guide-prerequisite">
                    {step.prerequisite}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      </section>
      <div className="coach-guide-follow-up">
        <section aria-labelledby="coach-next-steps-title">
          <h2 id="coach-next-steps-title">Your next steps</h2>
          <GuideActions actions={nextActions} />
        </section>
        <section aria-labelledby="coach-recommendations-title">
          <h2 id="coach-recommendations-title">Recommended for you</h2>
          <p>Based on your coach setup.</p>
          <GuideActions actions={recommendations} />
        </section>
      </div>
      <section
        className="coach-guide-upcoming"
        aria-labelledby="coach-upcoming-title"
      >
        <h2 id="coach-upcoming-title">Coming soon</h2>
        <ul className="coach-guide-upcoming-list">
          {upcomingFeatures.map(({ title, description, Icon }) => (
            <li key={title}>
              <span className="coach-guide-action-icon">
                <Icon size={20} aria-hidden="true" />
              </span>
              <div>
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
