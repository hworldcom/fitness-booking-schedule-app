import Link from "next/link";
import { ArrowUpRight, Pencil } from "lucide-react";
import { signInHref } from "@/auth/return-to";
import { PERSONAL_SETTINGS_PATH } from "@/auth/workspace-view";
import settingsStyles from "@/components/workspace-settings.module.css";
import { memberProfileHref, memberPublicHref } from "@/domain/member-profile";
import { ProtectedAccessUnavailable } from "@/features/auth/protected-access";
import { protectedPageAccess } from "@/server/authorization/page-access";
import { ownedMemberProfileLink } from "@/server/member-profiles/public-link";

export const metadata = { title: "Personal workspace settings" };

export default async function Page() {
  const access = await protectedPageAccess(PERSONAL_SETTINGS_PATH);
  if (access.status !== "authorized") {
    return access.status === "unavailable" ? (
      <ProtectedAccessUnavailable />
    ) : (
      <section className="protected-access-state">
        <h1>Sign in to manage your profile.</h1>
        <Link className="button dark" href={signInHref(PERSONAL_SETTINGS_PATH)}>
          Go to sign-in
        </Link>
      </section>
    );
  }

  const ownLink = await ownedMemberProfileLink();
  const viewHref =
    ownLink?.enabled && ownLink.slug && ownLink.profileId === access.profileId
      ? memberPublicHref(ownLink.slug)
      : memberProfileHref(access.profileId);

  return (
    <div className={settingsStyles.settings}>
      <header className={settingsStyles.header}>
        <h1>Workspace settings</h1>
        <div className={settingsStyles.siteActions}>
          <Link
            className="button secondary"
            href={viewHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            View personal profile <ArrowUpRight size={17} aria-hidden="true" />
          </Link>
          <Link className="button dark" href="/profile">
            <Pencil size={16} aria-hidden="true" /> Edit personal profile
          </Link>
        </div>
      </header>
    </div>
  );
}
