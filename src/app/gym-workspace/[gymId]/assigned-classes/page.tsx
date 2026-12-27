import Link from "next/link";
import { notFound } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { BUSINESS_WORKSPACE_LABEL } from "@/auth/workspace-view";
import { CommunitiesSelector } from "@/components/communities-selector";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import {
  assignedGymWorkspacePath,
  GYM_TIME_ZONE,
} from "@/domain/gym-workspace";
import { MembershipDirectoryAccess } from "@/features/communities/directory-access";
import { assignedGymWorkspace } from "@/server/communities/business-workspace-service";
import "@/features/communities/gym-workspace.css";

export const metadata = { title: "My classes", robots: { index: false } };
export const dynamic = "force-dynamic";

const classDateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: GYM_TIME_ZONE,
});

const classLabels = {
  published: "Published",
  unpublished: "Unpublished",
  cancelled: "Cancelled",
};

export default async function Page({
  params,
}: {
  params: Promise<{ gymId: string }>;
}) {
  const { gymId } = await params;
  if (!isCanonicalUuid(gymId)) notFound();

  const href = assignedGymWorkspacePath(gymId.toLowerCase());
  const result = await assignedGymWorkspace(gymId);
  if (result.status !== "authorized" || !result.value) {
    const signedOut = result.status === "signed-out";
    const unavailable =
      result.status === "unavailable" || result.status === "preview";
    return (
      <section className="protected-access-state">
        <h1>My classes</h1>
        <p>
          {signedOut
            ? "Sign in to view your assigned classes."
            : unavailable
              ? "We couldn’t verify your access to this workspace."
              : "Your account doesn’t have instructor access to this gym."}
        </p>
        <Link
          className="button secondary"
          href={signedOut ? signInHref(href) : unavailable ? href : "/sessions"}
        >
          {signedOut
            ? "Sign in"
            : unavailable
              ? "Try again"
              : "Open personal workspace"}
        </Link>
      </section>
    );
  }

  const { actorIdentity, schedule } = result.value;
  const { workspace, classes } = schedule;
  return (
    <MembershipDirectoryAccess
      subject={result.actor.authUserId}
      actorIdentity={actorIdentity}
      href={href}
      label="my classes"
    >
      <section className="gym-workspace-frame">
        <aside>
          <strong>{workspace.name}</strong>
          <p>{BUSINESS_WORKSPACE_LABEL}</p>
          <CommunitiesSelector
            current={{ kind: "gym", id: workspace.id, name: workspace.name }}
          />
          <nav aria-label="Instructor workspace">
            <Link href={href} aria-current="page">
              My classes
            </Link>
          </nav>
        </aside>
        <div className="gym-workspace-content">
          <header className="gym-workspace-heading">
            <h1>My classes</h1>
          </header>
          <section className="gym-workspace-card" aria-label="Assigned classes">
            {classes.length === 0 ? (
              <p>You have no upcoming assigned classes at this gym.</p>
            ) : (
              <ul className="gym-assigned-classes">
                {classes.map((entry) => (
                  <li key={entry.id}>
                    <h2>{entry.name}</h2>
                    <p>
                      <time dateTime={entry.startsAt}>
                        {classDateTime.format(new Date(entry.startsAt))}
                      </time>
                      {" · "}
                      {entry.durationMinutes} min
                      {" · "}
                      {classLabels[entry.status]}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </section>
    </MembershipDirectoryAccess>
  );
}
