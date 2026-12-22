import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Compass, UsersRound } from "lucide-react";
import { CREATE_COMMUNITY_PATH } from "@/domain/gym-community";
import { AccountEntryLayout } from "@/features/auth/account-entry-layout";

export const metadata: Metadata = {
  title: "Get Started",
  description:
    "Find private training, discover fitness events, or create a community on MovX Club.",
};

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
        <Link
          className="account-entry-athlete"
          href={CREATE_COMMUNITY_PATH}
          prefetch={false}
          aria-labelledby="account-entry-community-title"
          aria-describedby="account-entry-community-description"
        >
          <span className="account-entry-option-icon" aria-hidden="true">
            <UsersRound size={18} />
          </span>
          <span className="account-entry-option-copy">
            <strong id="account-entry-community-title">
              Create a community
            </strong>
            <span id="account-entry-community-description">
              Apply as a coach, gym, or studio.
            </span>
          </span>
          <ArrowUpRight size={20} aria-hidden="true" />
        </Link>
      </div>
    </AccountEntryLayout>
  );
}
