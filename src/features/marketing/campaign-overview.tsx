import { Mail, MessageSquare } from "lucide-react";
import styles from "./campaign-overview.module.css";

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

export function CampaignOverview({
  host,
  showHeading = false,
}: {
  host: "coach" | "gym";
  showHeading?: boolean;
}) {
  return (
    <div className={styles.marketing}>
      <header className={styles.header}>
        {showHeading && <h1>Marketing</h1>}
        <p>
          {host === "coach"
            ? "Reach athletes who opt in to updates from your coaching business."
            : "Reach people who opt in to updates from your gym."}
        </p>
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
