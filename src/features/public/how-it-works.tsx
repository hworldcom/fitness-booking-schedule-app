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
  CalendarDays,
} from "lucide-react";
import { TrainingCalendarIntro } from "./training-calendar-intro";

export function HowItWorksStory() {
  return (
    <div className="how-page">
      <section className="hero wrap" aria-labelledby="hero-title">
        <div className="hero-copy">
          <span className="eyebrow">HOW IT WORKS</span>
          <h1 id="hero-title">
            Your training.
            <br />
            <span>Your rhythm.</span>
          </h1>
          <p>
            Find a coach, join a group or build your own routine. Plan your
            training and recovery, and track your completed activity in one
            place.
          </p>
          <span className="hero-note">
            With a coach, with a group, or on your own.
          </span>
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
            <p>Your coach + your group</p>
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
          <h2 id="athletes-title">
            Your goals.
            <br className="mobile-break" /> Your kind of training.
          </h2>
          <p>
            Choose focused time with a coach, find a group that feels right, or
            make space for training on your own.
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
            <Link className="text-action" href="/explore">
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
            <h3>Find your kind of group.</h3>
            <p>
              Enjoy the motivation of training together. Prefer a more personal
              class? Look for a smaller group with more room for individual
              guidance.
            </p>
            <ul className="benefits">
              <li>
                <Check className="icon" aria-hidden="true" />
                Learn and make progress together
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Find smaller classes for closer coaching
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Check class size and minimum participants
              </li>
            </ul>
            <Link className="text-action" href="/events">
              Explore group classes
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
          </article>
          <article className="training-card routine-card">
            <div className="training-card-top">
              <span className="format-icon purple">
                <CalendarDays className="icon" aria-hidden="true" />
              </span>
              <span className="soft-label">YOUR OWN PACE</span>
            </div>
            <span className="eyebrow card-eyebrow">PERSONAL ROUTINES</span>
            <h3>Build your own routine.</h3>
            <p>
              Make a plan for the training you do on your own. Add recurring
              workouts or individual activities, then record what you completed.
            </p>
            <ul className="benefits">
              <li>
                <Check className="icon" aria-hidden="true" />
                Plan a week that works for you
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Log workouts and add private notes
              </li>
              <li>
                <Check className="icon" aria-hidden="true" />
                Use it with or without a coach
              </li>
            </ul>
            <Link className="text-action" href="/sessions/routine">
              Plan my routine <ArrowRight className="icon" aria-hidden="true" />
            </Link>
          </article>
        </div>
        <TrainingCalendarIntro
          id="how-training-calendar-title"
          title="Keep your training in view."
          description="See your plans and booked sessions together in your calendar. Record attendance, add notes, and see how often you trained this week or month."
        />
        <div className="journey-heading">
          <h3>Ready to train with a coach?</h3>
          <span>Three steps to your session</span>
        </div>
        <ol className="steps athlete-steps">
          <li>
            <span className="step-number">01</span>
            <div>
              <h4>Find your fit</h4>
              <p>
                Explore coaches and classes by what you want to train and where
                you want to go.
              </p>
            </div>
          </li>
          <li>
            <span className="step-number">02</span>
            <div>
              <h4>Choose your session</h4>
              <p>
                Request an available private session or reserve a place in a
                group class.
              </p>
            </div>
          </li>
          <li>
            <span className="step-number">03</span>
            <div>
              <h4>Check your confirmation</h4>
              <p>
                Private sessions need coach acceptance. For groups, check that
                your participation is approved and the session is confirmed.
              </p>
            </div>
          </li>
        </ol>
        <div className="helpful-note">
          <CalendarCheck2 className="icon" aria-hidden="true" />
          <p>
            <strong>Help your group get going.</strong> Group classes need a
            minimum number of approved participants before the coach can
            confirm. Invite a friend and check the latest status before heading
            out.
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
              Run a gym or studio? Tell us about your venue and the private
              training or group sessions your coaches offer. MovX will follow up
              by email.
            </p>
          </div>
          <div className="coach-panel-footer">
            <a
              className="button primary"
              href="mailto:hello@movx.club?subject=Gym%20or%20studio%20interest"
            >
              Contact MovX <ArrowRight className="icon" aria-hidden="true" />
            </a>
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
              <h2 id="coaches-title">
                Your coaching.
                <br />
                Two ways to train.
              </h2>
              <p>
                Offer individual attention or bring a group together—with your
                schedule and bookings in one place.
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
                <h3>Group sessions</h3>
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
                  Set the venue, price and group size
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
                <h3>Set up your training</h3>
                <p>
                  Add your locations, private availability and group classes.
                  You choose the times and group sizes.
                </p>
              </div>
            </li>
            <li>
              <span className="step-number">03</span>
              <div>
                <h3>Keep it all moving</h3>
                <p>
                  Review private requests, confirm group sessions and manage
                  your upcoming training.
                </p>
              </div>
            </li>
          </ol>
          <div className="coach-panel-footer">
            <Link
              className="button primary"
              href="/sign-in?intent=coach&returnTo=%2Fprofile%2Fcoach"
            >
              Become a coach
              <ArrowRight className="icon" aria-hidden="true" />
            </Link>
            <span>One profile. One calendar. Your coaching business.</span>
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
              You can browse coaches and group classes without an account. Sign
              in when you’re ready to plan a routine, log your activity, request
              a private session or reserve a group place.
            </p>
          </details>
          <details>
            <summary>
              Can I use MovX without booking a coach?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              Yes. Create an account to plan your own workouts and log your
              activity. Your personal calendar and training notes are private.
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
              Personal workouts aren’t exported, and changes in Google Calendar
              don’t change your MovX bookings.
            </p>
          </details>
          <details>
            <summary>
              When is my session confirmed?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              A private session is confirmed when the coach accepts your
              request. Joining a group holds your seat while the coach reviews
              your participation. The class needs its minimum number of approved
              participants before the coach separately confirms it. Reaching the
              minimum does not confirm the class automatically. If the coach has
              not confirmed by the decision deadline, the class becomes Not
              confirmed. Check the session’s current status in MovX.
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
              MovX does not collect payments. Group classes show whether they’re
              free or paid at the session. For paid group classes, the coach
              collects payment at the venue.
            </p>
          </details>
          <details>
            <summary>
              What if my plans change?
              <Plus className="icon" aria-hidden="true" />
            </summary>
            <p>
              You can withdraw a pending private request or cancel a confirmed
              private session before it starts. You can also leave a group
              before its start time. Check your sessions in MovX for the latest
              status, including any coach cancellation.
            </p>
          </details>
        </div>
      </section>
      <section className="final-cta wrap" aria-labelledby="cta-title">
        <span className="eyebrow">YOUR NEXT STEP</span>
        <h2 id="cta-title">
          Find your training.
          <br />
          Find your rhythm.
        </h2>
        <p>Find a session that fits, or start with a routine of your own.</p>
        <div className="final-actions">
          <Link className="button primary" href="/explore">
            Explore coaches
            <ArrowRight className="icon" aria-hidden="true" />
          </Link>
          <Link className="button secondary" href="/events">
            Find a group class
          </Link>
          <Link className="button secondary" href="/sessions/routine">
            Plan my routine
          </Link>
        </div>
      </section>
    </div>
  );
}
