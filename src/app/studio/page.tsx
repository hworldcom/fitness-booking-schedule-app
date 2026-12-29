import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { businessWorkspaceHref } from "@/domain/business-workspaces";
import { MembershipDirectoryAccess } from "@/features/communities/directory-access";
import { businessWorkspaceDirectory } from "@/server/communities/business-workspace-service";
import {
  STUDIO_PATH,
  studioPilotConfiguration,
} from "@/server/studio-pilot-config";
import { studioStartUrl } from "@/server/studio-pilot-paths";

export const metadata = { title: "Studio" };

function workspacePageHref(after: string) {
  return `${STUDIO_PATH}?after=${encodeURIComponent(after)}`;
}

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ after?: string | string[] }>;
}) {
  const pilot = studioPilotConfiguration();
  if (!pilot || (await headers()).get("host") !== pilot.studioHost) notFound();

  const { after } = await searchParams;
  const result = Array.isArray(after)
    ? { status: "invalid" as const }
    : await businessWorkspaceDirectory(after ?? null);
  const href =
    typeof after === "string" ? workspacePageHref(after) : STUDIO_PATH;

  if (result.status !== "authorized") {
    const signedOut = result.status === "signed-out";
    const invalid = result.status === "invalid";
    return (
      <section className="studio-directory protected-access-state">
        <h1>Studio</h1>
        <p role="status">
          {signedOut
            ? "Sign in to see your workspaces."
            : invalid
              ? "This workspace page is unavailable."
              : "We couldn’t verify your workspaces."}
        </p>
        <Link
          className="button secondary"
          href={
            signedOut
              ? studioStartUrl(pilot, href).href
              : invalid
                ? STUDIO_PATH
                : href
          }
        >
          {signedOut ? "Sign in" : invalid ? "Back to Studio" : "Try again"}
        </Link>
      </section>
    );
  }

  const { page, actorIdentity } = result.value;
  return (
    <MembershipDirectoryAccess
      subject={result.actor.authUserId}
      actorIdentity={actorIdentity}
      href={href}
      label="Studio"
    >
      <div className="studio-directory">
        <h1>Studio</h1>
        {page.workspaces.length === 0 ? (
          <section aria-label="Workspaces">
            <p>
              {after
                ? "No more workspaces."
                : "You don’t have access to a business workspace yet."}
            </p>
          </section>
        ) : (
          <ul className="studio-workspaces" role="list" aria-label="Workspaces">
            {page.workspaces.map((workspace) => {
              const route = businessWorkspaceHref(workspace);
              const instructor = workspace.role === "instructor";
              return (
                <li
                  className="studio-workspace-card"
                  key={`${workspace.kind}:${workspace.id}`}
                >
                  <p>
                    {workspace.kind === "coach"
                      ? "Coach"
                      : instructor
                        ? "Gym instructor"
                        : "Gym owner"}
                  </p>
                  <h2>{workspace.name}</h2>
                  <Link
                    className="button secondary"
                    aria-label={
                      instructor
                        ? `View my classes at ${workspace.name}`
                        : `Open ${workspace.name}`
                    }
                    href={instructor ? route : pilot.canonical + route}
                  >
                    {instructor ? "View my classes" : "Open workspace"}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {(after || page.nextAfter) && (
          <nav
            className="studio-directory-pagination"
            aria-label="Workspace pages"
          >
            {after && (
              <Link className="button secondary" href={STUDIO_PATH}>
                First page
              </Link>
            )}
            {page.nextAfter && (
              <Link
                className="button secondary"
                href={workspacePageHref(page.nextAfter)}
              >
                More workspaces
              </Link>
            )}
          </nav>
        )}
      </div>
    </MembershipDirectoryAccess>
  );
}
