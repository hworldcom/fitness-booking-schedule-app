import Link from "next/link";
import { authenticationStageHref } from "@/auth/return-to";
import { AccountEntryLayout } from "@/features/auth/account-entry-layout";
import {
  CREATE_COMMUNITY_PATH,
  GYM_APPLICATION_PATH,
} from "@/domain/gym-community";

export function CommunityApplicationAccess({
  kind,
}: {
  kind: "coach" | "gym";
}) {
  const returnTo = kind === "coach" ? "/profile/coach" : GYM_APPLICATION_PATH;
  const intent = kind === "coach" ? "coach" : null;
  return (
    <AccountEntryLayout>
      <header>
        <h1>{kind === "coach" ? "Coach application" : "Gym application"}</h1>
        <p>
          Use a verified MovX account to apply and check your application
          status.
        </p>
      </header>
      <div className="protected-access-actions">
        <Link
          className="button dark"
          href={authenticationStageHref("register", returnTo, intent)}
        >
          Create an account
        </Link>
        <Link
          className="button secondary"
          href={authenticationStageHref("sign-in", returnTo, intent)}
        >
          Sign in
        </Link>
      </div>
      <Link href={CREATE_COMMUNITY_PATH}>Choose a community type</Link>
    </AccountEntryLayout>
  );
}
