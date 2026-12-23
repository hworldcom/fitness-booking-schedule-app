import { accountSectionHref } from "@/account/sections";
import {
  CREATE_COMMUNITY_PATH,
  GYM_APPLICATION_PATH,
} from "@/domain/gym-community";
import { GUIDE_PATHS, type HostGuideAudience } from "@/domain/public-guides";
import { exploreGroupActivitiesHref } from "@/explore/contracts";
import {
  ArrowRight,
  Building2,
  CalendarCheck2,
  CalendarDays,
  Check,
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
          <h1 id="athletes-title">Find classes, events and private training</h1>
          <p>
            Try a class or event that catches your eye, or find a gym or coach
            whose style suits the way you like to train.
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
          <h2 id="benefits-title">Find a session or a community that fits</h2>
        </div>
        <div className="training-grid">
          <article className="training-card">
            <span className="format-icon purple">
              <CalendarDays className="icon" aria-hidden="true" />
            </span>
            <h3>Start with a class or event</h3>
            <p>
              A boxing fundamentals class or a handstand workshop can introduce
              you to a new training community. See who’s hosting and what else
              they offer in Explore.
            </p>
          </article>
          <article className="training-card">
            <span className="format-icon purple">
              <UserRound className="icon" aria-hidden="true" />
            </span>
            <h3>Find a gym or coach that matches your style</h3>
            <p>
              Read profiles and session descriptions to get a feel for the
              training. Look for an upbeat group, a beginner-friendly class or a
              coach who gives detailed feedback on technique.
            </p>
          </article>
          <article className="training-card group-card">
            <span className="format-icon green">
              <UsersRound className="icon" aria-hidden="true" />
            </span>
            <h3>Keep training with a community you like</h3>
            <p>
              Follow gyms and coaches you’d train with again and find them in
              Communities. Request to join a coach’s community to see and
              register for member-only events once approved.
            </p>
          </article>
          <article className="training-card group-card">
            <span className="format-icon green">
              <Tag className="icon" aria-hidden="true" />
            </span>
            <h3>Special offers we’re exploring</h3>
            <p>
              A gym could give followers an introductory offer to try a class
              with the group. A coach could set aside discounted workshop spots
              for approved community members.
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
                See upcoming sessions, requests and cancellations in My
                bookings. Check your status before heading out.
              </p>
            </div>
          </li>
        </ol>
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
              Do I need an account to book?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Browse public booking pages and activities in Explore as a guest.
              Sign in with a verified MovX account when you’re ready to reserve
              a spot or send a booking request.
            </p>
          </details>
          <details>
            <summary>
              When is my booking confirmed?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Gym classes and events confirm immediately when there’s space. A
              private session confirms when the coach accepts your request.
            </p>
            <p>
              For coach-led events, registering holds a spot while the coach
              reviews your request. The coach approves your participation and
              confirms the event separately once it reaches its minimum number
              of approved participants. Check both statuses in My bookings.
              Events that miss the confirmation deadline show as{" "}
              <strong>Not confirmed</strong>.
            </p>
          </details>
          <details>
            <summary>
              How do I access member-only events?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Request to join the community from the coach’s profile. Once the
              coach approves your membership, you can see and register for their
              member-only events. Each event has its own approval and
              confirmation process.
            </p>
          </details>
          <details>
            <summary>
              Where do I see the price and pay?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              The class or event page shows the price. Pay any listed fee
              directly to the gym or coach at the venue.
            </p>
          </details>
          <details>
            <summary>
              How do I cancel a booking or request?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Open My bookings. Before the session starts, you can withdraw a
              pending private request, cancel a gym reservation or confirmed
              private session, or leave a coach-led event.
            </p>
          </details>
          <details>
            <summary>
              Can I sync bookings to Google Calendar?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Open Account → Connected calendars to connect Google Calendar and
              enable sync for eligible upcoming confirmed bookings. Rescheduling
              or final cancellation in MovX updates your Google Calendar copy.
              You can pause sync in account settings.
            </p>
            <Link
              className="button secondary"
              href={accountSectionHref("connected-calendars")}
            >
              Connect Google Calendar{" "}
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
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
