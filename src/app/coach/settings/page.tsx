import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight, CreditCard, DoorOpen, Mail, Pencil } from "lucide-react";
import { signInHref } from "@/auth/return-to";
import { BOOKING_SITE_IMPORT_HREF } from "@/domain/booking-site-import";
import { COACH_SETTINGS_HREF } from "@/domain/coach-workspace";
import { CoachApplicationGate } from "@/features/coaches/coach-application-gate";
import { CoachWorkspaceOwnerBoundary } from "@/features/coaches/coach-workspace-owner-boundary";
import {
  confirmedPublicBookingSitePath,
  currentCoachAvailabilityWorkspace,
} from "@/server/coaches/service";
import styles from "./settings.module.css";

export const metadata = { title: "Coach business settings" };

const businessSettings = [
  { title: "Payments and fees", item: "Fees", Icon: CreditCard },
  { title: "Your community", item: "Email notifications", Icon: Mail },
  { title: "Tools", item: "Rooms and equipment", Icon: DoorOpen },
] as const;

export default async function Page() {
  const state = await currentCoachAvailabilityWorkspace(false);
  const signIn = signInHref(COACH_SETTINGS_HREF);
  if (state.status === "signed-out") redirect(signIn);
  if (state.status === "forbidden") redirect(`${signIn}&reason=forbidden`);
  if (state.status !== "authorized") {
    const preview = state.status === "preview";
    return (
      <section
        className="protected-access-state"
        role={preview ? undefined : "alert"}
      >
        <h1>
          {preview
            ? "Sign in to open coach settings."
            : "We couldn’t verify your coach workspace right now."}
        </h1>
        <Link
          className="button secondary"
          href={preview ? signIn : COACH_SETTINGS_HREF}
        >
          {preview ? "Go to sign-in" : "Try again"}
        </Link>
      </section>
    );
  }
  if (!["approved", "demo"].includes(state.coachAccess.status))
    return <CoachApplicationGate access={state.coachAccess} />;

  const { coach } = state;
  const publicHref =
    coach?.visibility === "visible"
      ? await confirmedPublicBookingSitePath(coach.slug, coach.profileId)
      : null;
  let publicStatus = "Create your booking site to get a public link.";
  if (coach)
    publicStatus =
      coach.visibility === "visible"
        ? "The public link is temporarily unavailable."
        : "Publish your booking site to make it available to visitors.";

  return (
    <CoachWorkspaceOwnerBoundary
      scope={state.actorScope}
      actorIdentity={state.actorIdentity}
      returnHref={COACH_SETTINGS_HREF}
    >
      <div className={styles.settings}>
        <header className={styles.header}>
          <div>
            <h1>Settings</h1>
            <p>Manage your booking site and coaching business.</p>
          </div>
          <div className={styles.siteActions}>
            {publicHref ? (
              <Link
                className="button secondary"
                href={publicHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                View booking site <ArrowUpRight size={17} aria-hidden="true" />
              </Link>
            ) : (
              <button
                className="button secondary"
                type="button"
                disabled
                aria-describedby="coach-public-site-status"
              >
                View booking site <ArrowUpRight size={17} aria-hidden="true" />
              </button>
            )}
            <Link
              className="button dark"
              href={coach ? "/profile/coach" : BOOKING_SITE_IMPORT_HREF}
            >
              <Pencil size={16} aria-hidden="true" /> Edit booking site
            </Link>
          </div>
        </header>
        {!publicHref && (
          <p className={styles.siteStatus} id="coach-public-site-status">
            {publicStatus}
          </p>
        )}
        <div className={styles.sections}>
          {businessSettings.map(({ title, item, Icon }, index) => (
            <section
              className={styles.section}
              key={title}
              aria-labelledby={`coach-setting-${index}`}
            >
              <h2 id={`coach-setting-${index}`}>{title}</h2>
              <div className={styles.setting}>
                <span className={styles.icon}>
                  <Icon size={20} aria-hidden="true" />
                </span>
                <div>
                  <h3>{item}</h3>
                  <p>Coming soon</p>
                </div>
              </div>
            </section>
          ))}
        </div>
      </div>
    </CoachWorkspaceOwnerBoundary>
  );
}
