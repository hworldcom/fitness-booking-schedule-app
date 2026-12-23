import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Building2, UserRound } from "lucide-react";
import { GYM_APPLICATION_PATH } from "@/domain/gym-community";
import { AccountEntryLayout } from "@/features/auth/account-entry-layout";

export const metadata: Metadata = { title: "Create a community" };

export default function Page() {
  return (
    <AccountEntryLayout>
      <header>
        <h1>Create a community</h1>
        <p>
          Choose the type of business you run. Once approved, you can publish
          your booking page and share it with clients.
        </p>
      </header>
      <div className="account-entry-options">
        <Link className="account-entry-athlete" href="/create-community/coach">
          <span className="account-entry-option-icon">
            <UserRound size={18} aria-hidden="true" />
          </span>
          <span className="account-entry-option-copy">
            <strong>Coach</strong>
            <span>Publish a booking page for private training and events.</span>
          </span>
          <ArrowUpRight size={20} aria-hidden="true" />
        </Link>
        <Link className="account-entry-athlete" href={GYM_APPLICATION_PATH}>
          <span className="account-entry-option-icon">
            <Building2 size={18} aria-hidden="true" />
          </span>
          <span className="account-entry-option-copy">
            <strong>Gym or studio</strong>
            <span>
              Publish your schedule and manage class and event reservations.
            </span>
          </span>
          <ArrowUpRight size={20} aria-hidden="true" />
        </Link>
      </div>
    </AccountEntryLayout>
  );
}
