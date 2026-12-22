import Link from "next/link";
import {
  CREATE_COMMUNITY_PATH,
  GYM_APPLICATION_PATH,
} from "@/domain/gym-community";
import { GYM_WORKSPACE_PATH } from "@/domain/gym-workspace";
import { CommunityApplicationAccess } from "@/features/communities/application-access";
import {
  GymApplicationForm,
  GymPublicationForm,
} from "@/features/communities/gym-application-form";
import { MembershipDirectoryAccess } from "@/features/communities/directory-access";
import { resolveLocationSearchConfiguration } from "@/location";
import { ownedGymApplication } from "@/server/communities/gym-service";
import { saveGymApplicationAction, setGymPublicationAction } from "./actions";
import "@/features/coaches/booking-site-drafting.css";
import "@/features/communities/gym-community.css";

export const metadata = { title: "Gym application" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const result = await ownedGymApplication();
  if (result.status === "signed-out" || result.status === "preview")
    return <CommunityApplicationAccess kind="gym" />;
  if (result.status !== "authorized")
    return (
      <section className="protected-access-state" role="alert">
        <h1>Gym application unavailable</h1>
        <p>We couldn’t verify access to your application.</p>
        <Link className="button secondary" href={GYM_APPLICATION_PATH}>
          Try again
        </Link>
      </section>
    );
  const { application, actorIdentity, scope } = result.value;
  const status = application?.status;
  return (
    <MembershipDirectoryAccess
      subject={result.actor.authUserId}
      actorIdentity={actorIdentity}
      href={GYM_APPLICATION_PATH}
      label="gym application"
    >
      <section className="gym-application-page">
        <Link href={CREATE_COMMUNITY_PATH}>← Create a community</Link>
        <header>
          <h1>
            {status === "approved" ? application?.name : "Gym application"}
          </h1>
          <p>
            {status === "pending"
              ? "Your application is pending MovX review."
              : status === "rejected"
                ? "MovX has requested changes. Update your details to resubmit."
                : status === "approved"
                  ? application?.published
                    ? "Your gym is listed in Communities."
                    : "Your application is approved. Publish your gym when you’re ready."
                  : status === "suspended"
                    ? "Your gym application is suspended. Contact MovX for help."
                    : "Submit your gym or studio for MovX review before publishing it in Communities."}
          </p>
        </header>
        {(status === "rejected" || status === "suspended") &&
          application?.decisionReason && (
            <p className="gym-application-panel">
              {application.decisionReason}
            </p>
          )}
        {application && status === "approved" ? (
          <>
            <Link className="button secondary" href={GYM_WORKSPACE_PATH}>
              Open gym workspace
            </Link>
            <GymPublicationForm
              key={application.revision}
              application={application}
              saveAction={setGymPublicationAction.bind(null, scope)}
            />
          </>
        ) : (
          status !== "suspended" && (
            <GymApplicationForm
              key={application?.revision ?? 0}
              application={application}
              searchConfiguration={resolveLocationSearchConfiguration(
                process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY,
              )}
              saveAction={saveGymApplicationAction.bind(null, scope)}
            />
          )
        )}
      </section>
    </MembershipDirectoryAccess>
  );
}
