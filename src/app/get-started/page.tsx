import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, CalendarDays, Compass } from "lucide-react";
import { authenticationStageHref } from "@/auth/return-to";
import { AccountEntryLayout } from "@/features/auth/account-entry-layout";

export const metadata: Metadata = {
  title: "Get Started",
  description:
    "Find private training, discover fitness events, or coach on MovX Club.",
};

const coachProfile = "/profile/coach";

export default function GetStartedPage() {
  return (
    <AccountEntryLayout>
      <header>
        <h1>What brings you to MovX?</h1>
      </header>
      <div className="account-entry-options">
        <Link
          className="account-entry-athlete"
          href="/explore"
          prefetch={false}
          aria-labelledby="account-entry-athlete-title"
          aria-describedby="account-entry-athlete-description"
        >
          <span className="account-entry-option-icon" aria-hidden="true">
            <Compass size={18} />
          </span>
          <span className="account-entry-option-copy">
            <strong id="account-entry-athlete-title">I’m here to train</strong>
            <span id="account-entry-athlete-description">
              Find a coach or join a fitness event.
            </span>
          </span>
          <ArrowUpRight size={20} aria-hidden="true" />
        </Link>
        <section
          className="account-entry-coach"
          aria-labelledby="account-entry-coach-title"
        >
          <div className="account-entry-coach-heading">
            <span className="account-entry-option-icon" aria-hidden="true">
              <CalendarDays size={18} />
            </span>
            <div className="account-entry-option-copy">
              <h2 id="account-entry-coach-title">I’m here to coach</h2>
              <p>Manage your sessions, schedule and events.</p>
            </div>
          </div>
          <div className="account-entry-coach-links">
            <Link
              href={authenticationStageHref("sign-in", coachProfile, "coach")}
            >
              Sign in <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
            <Link
              href={authenticationStageHref("register", coachProfile, "coach")}
            >
              Apply to coach <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>
      {/* Native fragment navigation focuses the partner section. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a className="account-entry-partner" href="/how-it-works#gyms">
        <span>Run a gym or studio?</span>
        <strong>
          Partner with MovX <ArrowUpRight size={14} aria-hidden="true" />
        </strong>
      </a>
    </AccountEntryLayout>
  );
}
