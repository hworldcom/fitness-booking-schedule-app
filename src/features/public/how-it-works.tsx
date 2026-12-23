import { accountSectionHref } from "@/account/sections";
import {
  CREATE_COMMUNITY_PATH,
  GYM_APPLICATION_PATH,
} from "@/domain/gym-community";
import { GUIDE_PATHS, type HostGuideAudience } from "@/domain/public-guides";
import { exploreGroupActivitiesHref } from "@/explore/contracts";
import {
  ArrowRight,
  BookOpenCheck,
  Building2,
  CalendarCheck2,
  Check,
  MapPin,
  Plus,
  Sparkles,
  Tag,
  UserRound,
  UsersRound,
} from "lucide-react";
import Link from "next/link";

const hostGuideLinks = [
  { audience: "gyms", label: "For gyms" },
  { audience: "coaches", label: "For coaches" },
] as const;

function GymGuide() {
  return (
    <section className="coach-section wrap" aria-labelledby="gyms-title">
      <div className="coach-panel">
        <div className="coach-panel-heading">
          <div className="section-intro">
            <span className="eyebrow">FOR GYMS &amp; STUDIOS</span>
            <h1 id="gyms-title">Run your gym’s schedule</h1>
            <p>
              Give members one link to find your classes and events. List your
              gym in Explore to help new clients find you.
            </p>
          </div>
          <span className="coach-heading-icon" aria-hidden="true">
            <Building2 className="icon" />
          </span>
        </div>
        <div className="coach-formats">
          <article className="coach-service-card">
            <div className="coach-service-heading">
              <span className="mini-icon purple">
                <CalendarCheck2 className="icon" aria-hidden="true" />
              </span>
              <h2>Classes and events</h2>
            </div>
            <p>
              Publish your schedule, assign instructors and set the price and
              capacity for each class or event.
            </p>
          </article>
          <article className="coach-service-card coach-service-group">
            <div className="coach-service-heading">
              <span className="mini-icon green">
                <UsersRound className="icon" aria-hidden="true" />
              </span>
              <h2>Reservations and members</h2>
            </div>
            <p>
              See who’s booked and review requests to join your community from
              your gym workspace.
            </p>
          </article>
        </div>
        <div className="coach-panel-footer">
          <Link className="button primary" href={GYM_APPLICATION_PATH}>
            Apply as a gym
            <ArrowRight className="icon" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}

function CoachGuide() {
  return (
    <section className="coach-section wrap" aria-labelledby="coaches-title">
      <div className="coach-panel">
        <div className="coach-panel-heading">
          <div className="section-intro">
            <span className="eyebrow">FOR COACHES</span>
            <h1 id="coaches-title">Run your coaching business</h1>
            <p>
              Share a booking page where clients can request private training,
              register for events and ask to join your community. Choose whether
              to list your page in Explore.
            </p>
          </div>
          <span className="coach-heading-icon" aria-hidden="true">
            <CalendarCheck2 className="icon" aria-hidden="true" />
          </span>
        </div>
        <div className="coach-formats">
          <article className="coach-service-card">
            <div className="coach-service-heading">
              <span className="mini-icon purple">
                <UserRound className="icon" aria-hidden="true" />
              </span>
              <h2>Private training</h2>
            </div>
            <ul className="coach-service-benefits">
              <li>
                <Check className="icon" aria-hidden="true" />
                Publish your available times
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Choose which session requests to accept
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Coordinate directly with your athletes
              </li>
            </ul>
          </article>
          <article className="coach-service-card coach-service-group">
            <div className="coach-service-heading">
              <span className="mini-icon green">
                <UsersRound className="icon" aria-hidden="true" />
              </span>
              <h2>Events</h2>
            </div>
            <ul className="coach-service-benefits">
              <li>
                <Check className="icon" aria-hidden="true" />
                Publish training events
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Open events to the public or to approved community members
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Manage registrations and confirm your sessions
              </li>
            </ul>
          </article>
        </div>
        <ol className="steps coach-steps">
          <li>
            <span className="step-number">01</span>
            <div>
              <h2>Introduce yourself</h2>
              <p>
                Create your coach profile and complete the approval process
                before publishing.
              </p>
            </div>
          </li>
          <li>
            <span className="step-number">02</span>
            <div>
              <h2>Share your booking link</h2>
              <p>
                Add your locations, available times and events, then send your
                booking link to clients.
              </p>
            </div>
          </li>
          <li>
            <span className="step-number">03</span>
            <div>
              <h2>Manage your community</h2>
              <p>
                Review community and booking requests, manage registrations and
                confirm upcoming sessions.
              </p>
            </div>
          </li>
        </ol>
        <div className="coach-panel-footer">
          <Link
            className="button primary"
            href={`${CREATE_COMMUNITY_PATH}/coach`}
          >
            Apply as a coach
            <ArrowRight className="icon" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}

export function AthleteGuide() {
  return (
    <div className="how-page">
      <section
        className="hero wrap"
        id="athletes"
        tabIndex={-1}
        aria-labelledby="athletes-title"
      >
        <div className="hero-copy">
          <h1 id="athletes-title">Find training and book your spot</h1>
          <p>
            Discover gyms and coaches near you, reserve a class or event, or
            request one-to-one training.
          </p>
          <div className="athlete-actions">
            <Link className="button primary" href={exploreGroupActivitiesHref}>
              Browse classes and events
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
            <Link className="button secondary" href="/explore/communities">
              Explore communities
            </Link>
          </div>
          <a className="text-action guide-question-link" href="#questions">
            Booking questions
          </a>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-orbit orbit-one" aria-hidden="true"></div>
          <div className="art-orbit orbit-two" aria-hidden="true"></div>
          <span className="art-caption">
            <Sparkles className="icon" aria-hidden="true" />
            Training on MovX
          </span>
          <div className="illustration-card private-illustration">
            <div className="illustration-card-top">
              <span className="mini-icon purple">
                <UserRound className="icon" aria-hidden="true" />
              </span>
              <span className="format-tag">ONE-TO-ONE</span>
              <span className="illustration-number" aria-hidden="true">
                01
              </span>
            </div>
            <div className="connection-visual" aria-hidden="true">
              <span className="person-dot coach-dot">
                <UserRound className="icon" aria-hidden="true" />
              </span>
              <span className="connection-line"></span>
              <span className="person-dot athlete-dot">
                <UserRound className="icon" aria-hidden="true" />
              </span>
            </div>
            <strong>Private training</strong>
            <p>Request a time with a coach</p>
          </div>
          <div className="illustration-card group-illustration">
            <div className="illustration-card-top">
              <span className="mini-icon green">
                <UsersRound className="icon" aria-hidden="true" />
              </span>
              <span className="format-tag">GROUP TRAINING</span>
              <span className="illustration-number" aria-hidden="true">
                02
              </span>
            </div>
            <div className="group-visual" aria-hidden="true">
              <span></span>
              <span></span>
              <span className="group-leader">
                <UserRound className="icon" aria-hidden="true" />
              </span>
              <span></span>
              <span></span>
            </div>
            <strong>Classes and events</strong>
            <p>Find an upcoming date</p>
          </div>
        </div>
      </section>

      <section
        className="wrap section-space athlete-benefits"
        aria-labelledby="benefits-title"
      >
        <div className="section-intro">
          <h2 id="benefits-title">Find training that fits your week</h2>
        </div>
        <div className="training-grid">
          <article className="training-card">
            <span className="format-icon purple">
              <MapPin className="icon" aria-hidden="true" />
            </span>
            <h3>Find training nearby</h3>
            <p>
              Compare local classes, events and private training. See where and
              when each session takes place.
            </p>
          </article>
          <article className="training-card group-card">
            <span className="format-icon green">
              <Tag className="icon" aria-hidden="true" />
            </span>
            <h3>Find free sessions</h3>
            <p>
              Filter for free classes and events in Explore. For paid sessions,
              check the listed fee before you reserve.
            </p>
            <Link
              className="text-action"
              href={`${exploreGroupActivitiesHref}&max=0`}
            >
              Browse free sessions
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
          </article>
          <article className="training-card">
            <span className="format-icon purple">
              <BookOpenCheck className="icon" aria-hidden="true" />
            </span>
            <h3>Keep bookings in one place</h3>
            <p>
              See upcoming sessions, booking requests and cancellations in My
              bookings.
            </p>
          </article>
          <article className="training-card group-card">
            <span className="format-icon green">
              <UsersRound className="icon" aria-hidden="true" />
            </span>
            <h3>Stay connected between sessions</h3>
            <p>
              Follow gyms and coaches you like so you can find them again in
              Communities.
            </p>
          </article>
        </div>
      </section>

      <section
        className="wrap section-space athlete-booking"
        aria-labelledby="booking-title"
      >
        <div className="section-intro">
          <h2 id="booking-title">How to book</h2>
        </div>
        <ol className="steps athlete-steps">
          <li>
            <span className="step-number">01</span>
            <div>
              <h3>Find a session</h3>
              <p>
                Start in Explore or open a booking link from your gym or coach.
              </p>
            </div>
          </li>
          <li>
            <span className="step-number">02</span>
            <div>
              <h3>Reserve or request</h3>
              <p>
                Reserve a gym class or event, register for a coach-led event, or
                request a private session.
              </p>
            </div>
          </li>
          <li>
            <span className="step-number">03</span>
            <div>
              <h3>Check your confirmation</h3>
              <p>
                Gym reservations confirm when there’s space. Check My bookings
                for the coach’s decision on a private session or event.
              </p>
            </div>
          </li>
        </ol>
      </section>

      <section
        className="wrap athlete-community"
        aria-labelledby="community-title"
      >
        <div className="section-intro">
          <h2 id="community-title">Join a community</h2>
          <p>
            Request to join from a gym or coach profile. Once a coach approves
            your membership, you can see and register for their member-only
            events. Each event has its own confirmation.
          </p>
          <h3 className="community-offers-title">
            Community offers we’re exploring
          </h3>
          <p>
            A coach could offer followers a free spot at an introductory
            workshop or set aside a few discounted places for approved community
            members. The host would decide who can claim an offer and how many
            spots are available.
          </p>
        </div>
      </section>
      <section
        className="faq-section wrap section-space"
        id="questions"
        tabIndex={-1}
        aria-labelledby="questions-title"
      >
        <div className="section-intro">
          <h2 id="questions-title">Booking questions</h2>
        </div>
        <div className="faq-list">
          <details>
            <summary>
              Do I need an account to explore?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Anyone can browse public communities, classes and events. Sign in
              to request to join a community or book an activity.
            </p>
          </details>
          <details>
            <summary>
              Can I connect Google Calendar?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Yes. Open Account → Connected calendars to connect Google Calendar
              and enable booking sync. Your upcoming confirmed sessions are
              added automatically, including updates after rescheduling or final
              cancellation. You can pause sync anytime in account settings.
              Changes in Google Calendar don’t change your MovX bookings.
            </p>
            <Link
              className="button secondary"
              href={accountSectionHref("connected-calendars")}
            >
              Connect Google Calendar{" "}
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
          </details>
          <details>
            <summary>
              When is my session confirmed?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              A reservation for a gym class or event confirms immediately when
              there’s space. A private session is confirmed when the coach
              accepts your request. For a coach-led event, registration holds a
              place while the coach reviews it. Your participation needs
              approval, and the coach confirms the session separately once it
              reaches the minimum number of approved participants. If the
              deadline passes without confirmation, the session shows as Not
              confirmed. Check My bookings for the current status.
            </p>
          </details>
          <details>
            <summary>
              How small are the group classes?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Class sizes vary. If you’re looking for more individual attention,
              choose a smaller class and check its maximum group size before
              joining.
            </p>
          </details>
          <details>
            <summary>
              How do payments work?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Class and event listings show whether they’re free or paid. For
              paid activities, pay the gym or coach directly at the venue.
            </p>
          </details>
          <details>
            <summary>
              What if my plans change?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Before the session starts, you can withdraw a pending private
              request, cancel a gym reservation or confirmed private session, or
              leave a coach-led event. Check My bookings for the latest status.
            </p>
          </details>
        </div>
      </section>
      <nav
        className="wrap host-guide-links"
        aria-label="Guides for gyms and coaches"
      >
        {hostGuideLinks.map(({ audience, label }) => (
          <Link
            className="text-action"
            href={GUIDE_PATHS[audience]}
            id={audience}
            key={audience}
          >
            {label}
            <ArrowRight className="icon" aria-hidden="true" />
          </Link>
        ))}
      </nav>
    </div>
  );
}

const hostGuides = {
  gyms: GymGuide,
  coaches: CoachGuide,
};

export function HostGuide({ audience }: { audience: HostGuideAudience }) {
  const Guide = hostGuides[audience];
  return (
    <div className="how-page">
      <nav className="section-nav" aria-label="Host guides">
        <div className="wrap section-nav-inner">
          {hostGuideLinks.map(({ audience: target, label }) => (
            <Link
              aria-current={target === audience ? "page" : undefined}
              href={GUIDE_PATHS[target]}
              key={target}
            >
              {label}
            </Link>
          ))}
        </div>
      </nav>
      <Guide />
    </div>
  );
}
