import { Building2 } from "lucide-react";
import { Avatar } from "@/components/ui";
import { profileInitials } from "@/auth/profile-presentation";
import {
  gymChatHref,
  type GymChatHistory,
  type GymChatTarget,
} from "@/domain/gym-chat";
import { GymChatComposer } from "./gym-chat-composer";

const timestamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});

export function GymChatThread({
  target,
  thread,
  scope,
}: {
  target: GymChatTarget;
  thread: GymChatHistory;
  scope: string;
}) {
  return (
    <>
      <header className="mailbox-thread-header">
        <Avatar
          initials={profileInitials(thread.name)}
          color={thread.owner ? "blue" : "lavender"}
        />
        <div>
          <h2>{thread.name}</h2>
          <p>Gym conversation</p>
        </div>
      </header>
      <ol
        className="mailbox-entry-list mailbox-gym-history"
        aria-label="Message history"
      >
        {thread.messages.map((entry) => {
          const own = entry.fromOwner === thread.owner;
          return (
            <li
              className={`mailbox-message${own ? " own" : ""}`}
              key={entry.id}
            >
              <p>{entry.body}</p>
              <small>
                {own ? "You" : thread.name} ·{" "}
                <time dateTime={entry.createdAt}>
                  {timestamp.format(new Date(entry.createdAt))}
                </time>
              </small>
            </li>
          );
        })}
        {!thread.messages.length && (
          <li className="mailbox-empty">
            <Building2 aria-hidden="true" />
            <p>Ask the gym a question.</p>
          </li>
        )}
      </ol>
      <GymChatComposer
        key={gymChatHref(target.gymId, target.memberId)}
        target={target}
        scope={scope}
        name={thread.name}
      />
    </>
  );
}
