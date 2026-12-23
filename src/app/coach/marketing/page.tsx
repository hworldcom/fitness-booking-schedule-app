import Link from "next/link";
import { redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { COACH_MARKETING_HREF } from "@/domain/coach-workspace";
import { CoachApplicationGate } from "@/features/coaches/coach-application-gate";
import { CampaignOverview } from "@/features/marketing/campaign-overview";
import { currentCoachAccess } from "@/server/coaches/service";

export const metadata = { title: "Coach marketing" };

export default async function Page() {
  const state = await currentCoachAccess();
  const signIn = signInHref(COACH_MARKETING_HREF);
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
            ? "Sign in to open coach marketing."
            : "We couldn’t verify your coach workspace right now."}
        </h1>
        <Link
          className="button secondary"
          href={preview ? signIn : COACH_MARKETING_HREF}
        >
          {preview ? "Go to sign-in" : "Try again"}
        </Link>
      </section>
    );
  }
  if (!["approved", "demo"].includes(state.coachAccess.status))
    return <CoachApplicationGate access={state.coachAccess} />;

  return <CampaignOverview host="coach" showHeading />;
}
