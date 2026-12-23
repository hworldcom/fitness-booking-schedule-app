import { exploreGroupActivitiesHref } from "@/explore/contracts";
import Link from "next/link";
import {
  ArrowRight,
  ArrowDown,
  UserRound,
  UsersRound,
  Check,
  CalendarCheck2,
  Plus,
  Sparkles,
} from "lucide-react";
import { accountSectionHref } from "@/account/sections";

export function HowItWorksStory() {
  return (
    <div className="how-page">
      <section className="hero wrap" aria-labelledby="hero-title">
        <div className="hero-copy">
          <span className="eyebrow">HOW IT WORKS</span>
          <h1 id="hero-title">
            Find your people.
            <br />
            <span>Train together.</span>
          </h1>
          <p>
            MovX.club is where local gyms and coaches bring their training
            communities together. Find a group class, join an event or book
            one-to-one training.
          </p>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-orbit orbit-one" aria-hidden="true"></div>
          <div className="art-orbit orbit-two" aria-hidden="true"></div>
          <span className="art-caption">
            <Sparkles className="icon" aria-hidden="true" />
            Your training. Your way.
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
            <strong>
              A session built
              <br />
              around you.
            </strong>
            <p>You + your coach</p>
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
            <strong>
              Shared energy.
              <br />
              Personal progress.
            </strong>
            <p>Classes + events</p>
          </div>
          <span className="art-footnote">
            Find your people. Find your rhythm.
          </span>
        </div>
      </section>
      <nav className="section-nav" aria-label="On this page">
        <div className="wrap section-nav-inner">
          <span className="section-nav-label">FIND YOUR PATH</span>
          <div>
            <a href="#athletes">For athletes</a>
            <a href="#gyms">For gyms</a>
            <a href="#coaches">For coaches</a>
            <a href="#questions">Common questions</a>
          </div>
          <ArrowDown className="icon section-nav-arrow" aria-hidden="true" />
        </div>
      </nav>
      <section
        className="athletes-section wrap section-space"
        id="athletes"
        tabIndex={-1}
        aria-labelledby="athletes-title"
      >
        <div className="section-intro">
          <span className="eyebrow">FOR ATHLETES</span>
          <h2 id="athletes-title">Find a community that fits</h2>
          <p>
            Explore local gyms, studios and coaches. Follow the ones you like or
            request to join their communities from their profiles.
          </p>
        </div>
        <div className="training-grid">
          <article className="training-card private-card">
            <div className="training-card-top">
              <span className="format-icon purple">
                <UserRound className="icon" aria-hidden="true" />
              </span>
              <span className="soft-label">ONE-TO-ONE</span>
            </div>
            <span className="eyebrow card-eyebrow">PRIVATE TRAINING</span>
            <h3>Your time. Your coach.</h3>
            <p>
              A session focused on you, with space to work on your technique,
              build confidence and move towards your own goals.
            </p>
            <ul className="benefits">
              <li>
                <Check className="icon" aria-hidden="true" />
                Your coach’s undivided attention
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Guidance for your level and goals
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Choose from the coach’s available times
              </li>
            </ul>
            <Link className="text-action" href="/explore/communities">
              Find a coach
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
          </article>
          <article className="training-card group-card">
            <div className="training-card-top">
              <span className="format-icon green">
                <UsersRound className="icon" aria-hidden="true" />
              </span>
              <span className="soft-label green-label">BETTER TOGETHER</span>
            </div>
            <span className="eyebrow card-eyebrow">GROUP TRAINING</span>
            <h3>Classes and events</h3>
            <p>
              Try a class at a local gym, make it part of your week or join a
              coach-led event. Look for a smaller class if you want more
              individual guidance.
            </p>
            <ul className="benefits">
              <li>
                <Check className="icon" aria-hidden="true" />
                Reserve a spot in a gym class
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Join coach-led classes and events
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Check the time, venue and group size before joining
              </li>
            </ul>
            <Link className="text-action" href={exploreGroupActivitiesHref}>
              Browse classes and events
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
          </article>
        </div>
        <div className="journey-heading">
          <h3>From discovery to booking</h3>
        </div>
        <ol className="steps athlete-steps">
          <li>
            <span className="step-number">01</span>
            <div>
              <h4>Find your fit</h4>
              <p>
                Explore communities and activities by what you want to train and
                where you want to go.
              </p>
            </div>
          </li>
          <li>
            <span className="step-number">02</span>
            <div>
              <h4>Choose your session</h4>
              <p>
                Reserve a gym class, register for a coach-led class or event, or
                request a private session.
              </p>
            </div>
          </li>
          <li>
            <span className="step-number">03</span>
            <div>
              <h4>Check your confirmation</h4>
              <p>
                Check My bookings before you head out. A gym class reservation
                confirms right away when there’s space. For coach-led classes
                and events, check both your participation and the session status.
              </p>
            </div>
          </li>
        </ol>
        <div className="helpful-note">
          <CalendarCheck2 className="icon" aria-hidden="true" />
          <p>
            Some coach-led classes and events are for approved community
            members. Request to join the community from the coach’s profile.
          </p>
        </div>
      </section>
      <section
        className="coach-section wrap"
        id="gyms"
        tabIndex={-1}
        aria-labelledby="gyms-title"
      >
        <div className="coach-panel">
          <div className="section-intro">
            <h2 id="gyms-title">Gyms &amp; studios</h2>
            <p>
              Give your gym or studio a public home on MovX. Once your
              application is approved, you can publish your profile, list group
              classes and manage reservations and community requests. People can
              find your gym in Explore and book a spot in an upcoming class.
            </p>
          </div>
          <div className="coach-panel-footer">
            <Link className="button primary" href="/create-community">
              Create a community{" "}
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>
      <section
        className="coach-section wrap"
        id="coaches"
        tabIndex={-1}
        aria-labelledby="coaches-title"
      >
        <div className="coach-panel">
          <div className="coach-panel-heading">
            <div className="section-intro">
              <span className="eyebrow">FOR COACHES</span>
              <h2 id="coaches-title">Build a community around your coaching</h2>
              <p>
                Give athletes one place to find your training, request to join
                your community and see what’s coming up.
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
                <h3>Private training</h3>
              </div>
              <p className="coach-service-promise">
                One-to-one. Personal attention.
              </p>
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
                <h3>Classes and events</h3>
              </div>
              <p className="coach-service-promise">
                Train together. Share the energy.
              </p>
              <ul className="coach-service-benefits">
                <li>
                  <Check className="icon" aria-hidden="true" />
                  Publish classes and training events
                </li>
                <li>
                  <Check className="icon" aria-hidden="true" />
                  Offer sessions publicly or to approved community members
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
                <h3>Introduce yourself</h3>
                <p>
                  Create your coach profile and complete the approval process
                  before publishing.
                </p>
              </div>
            </li>
            <li>
              <span className="step-number">02</span>
              <div>
                <h3>Publish your schedule</h3>
                <p>
                  Add your locations, private availability and group activities.
                  Set the times, prices and group sizes.
                </p>
              </div>
            </li>
            <li>
              <span className="step-number">03</span>
              <div>
                <h3>Manage your community</h3>
                <p>
                  Review community and booking requests, manage registrations
                  and confirm upcoming sessions.
                </p>
              </div>
            </li>
          </ol>
          <div className="coach-panel-footer">
            <Link className="button primary" href="/create-community">
              Create a community
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>
      <section
        className="faq-section wrap section-space"
        id="questions"
        tabIndex={-1}
        aria-labelledby="questions-title"
      >
        <div className="section-intro">
          <span className="eyebrow">A LITTLE MORE CLARITY</span>
          <h2 id="questions-title">
            Good questions.
            <br />
            Simple answers.
          </h2>
          <p>A few things to know before your next session.</p>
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
              A gym class reservation confirms immediately when there’s space. A
              private session is confirmed when the coach accepts your request.
              For a coach-led class or event, registration holds a place while
              the coach reviews it. Your participation needs approval, and the coach
              confirms the session separately once it reaches the minimum number
              of approved participants. If the deadline passes without
              confirmation, the session shows as Not confirmed. Check My
              bookings for the current status.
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
              request, cancel a confirmed private session or gym class
              reservation, or leave a coach-led class or event. Check My
              bookings for the latest status.
            </p>
          </details>
        </div>
      </section>
      <section className="final-cta wrap" aria-labelledby="cta-title">
        <span className="eyebrow">YOUR NEXT STEP</span>
        <h2 id="cta-title">Find your next session</h2>
        <div className="final-actions">
          <Link className="button primary" href="/explore/communities">
            Explore communities
            <ArrowRight className="icon" aria-hidden="true" />
          </Link>
          <Link className="button secondary" href={exploreGroupActivitiesHref}>
            Find classes and events
          </Link>
        </div>
      </section>
    </div>
  );
}
