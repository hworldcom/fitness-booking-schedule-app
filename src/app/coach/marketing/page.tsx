import Link from "next/link";
import { redirect } from "next/navigation";
import { Mail, MessageSquare } from "lucide-react";
import { signInHref } from "@/auth/return-to";
import { COACH_MARKETING_HREF } from "@/domain/coach-workspace";
import { CoachApplicationGate } from "@/features/coaches/coach-application-gate";
import { currentCoachAccess } from "@/server/coaches/service";
import styles from "./marketing.module.css";

export const metadata = { title: "Coach marketing" };

const channels = [
  {
    title: "Email campaigns",
    description: "Share news, upcoming sessions and offers by email.",
    Icon: Mail,
  },
  {
    title: "SMS campaigns",
    description: "Send short updates and time-sensitive offers by text.",
    Icon: MessageSquare,
  },
] as const;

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

  return (
    <div className={styles.marketing}>
      <header className={styles.header}>
        <h1>Marketing</h1>
        <p>Reach athletes who opt in to updates from your coaching business.</p>
      </header>
      <div className={styles.channels}>
        {channels.map(({ title, description, Icon }) => (
          <section className={styles.channel} key={title}>
            <div className={styles.channelHeader}>
              <span className={styles.icon}>
                <Icon size={22} aria-hidden="true" />
              </span>
              <p className={styles.status}>Coming soon</p>
            </div>
            <h2>{title}</h2>
            <p>{description}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
