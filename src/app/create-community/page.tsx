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
        <p>Choose the type of community you want to list on MovX.</p>
      </header>
      <div className="account-entry-options">
        <Link className="account-entry-athlete" href="/create-community/coach">
          <span className="account-entry-option-icon">
            <UserRound size={18} aria-hidden="true" />
          </span>
          <span className="account-entry-option-copy">
            <strong>Coach</strong>
            <span>Offer training and publish your coaching profile.</span>
          </span>
          <ArrowUpRight size={20} aria-hidden="true" />
        </Link>
        <Link className="account-entry-athlete" href={GYM_APPLICATION_PATH}>
          <span className="account-entry-option-icon">
            <Building2 size={18} aria-hidden="true" />
          </span>
          <span className="account-entry-option-copy">
            <strong>Gym or studio</strong>
            <span>Apply to list your gym in Communities.</span>
          </span>
          <ArrowUpRight size={20} aria-hidden="true" />
        </Link>
      </div>
    </AccountEntryLayout>
  );
}
