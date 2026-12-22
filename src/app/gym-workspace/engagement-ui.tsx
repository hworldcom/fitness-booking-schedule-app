import { randomUUID } from "node:crypto";
import Link from "next/link";
import { MessageSquare, Plus, UsersRound } from "lucide-react";
import {
  gymCommunityAction,
  gymMessageAction,
} from "@/app/gym-workspace/engagement-actions";
import { signInHref } from "@/auth/return-to";
import { gymCommunityPath } from "@/domain/gym-community";
import { gymWorkspacePath, gymMessagePath } from "@/domain/gym-workspace";
import {
  gymCommunityRoster,
  gymCommunityStatus,
  gymMessageInbox,
  gymMessageThread,
  type GymCommunityIntent,
} from "@/server/communities/gym-engagement";
import { GymEngagementForm } from "@/features/communities/gym-engagement-forms";

type Thread = NonNullable<
  Extract<
    Awaited<ReturnType<typeof gymMessageThread>>,
    { status: "authorized" }
  >["value"]["data"]
>;

export async function GymProfileEngagement({ id }: { id: string }) {
  const result = await gymCommunityStatus(id);
  const contact = gymMessagePath(id);
  const returnTo = signInHref(gymCommunityPath(id));
  if (result.status === "signed-out" || result.status === "preview") {
    return (
      <>
        <Link className="gym-action" href={returnTo}>
          <Plus size={17} aria-hidden="true" /> Follow
        </Link>
        <Link className="gym-action" href={returnTo}>
          <UsersRound size={17} aria-hidden="true" /> Join community
        </Link>
        <Link className="gym-action" href={signInHref(contact)}>
          <MessageSquare size={17} aria-hidden="true" /> Message
        </Link>
      </>
    );
  }
  if (result.status !== "authorized" || !result.value.data) {
    return (
      <p className="gym-profile-action-status" role="status">
        Community actions are temporarily unavailable.
      </p>
    );
  }
  const { data: status, scope } = result.value;
  if (status.owner)
    return (
      <Link className="gym-action" href={gymWorkspacePath("community")}>
        Manage community
      </Link>
    );
  const change = (intent: GymCommunityIntent) =>
    gymCommunityAction.bind(null, {
      id,
      member: null,
      intent,
      revision: status.revision,
      request: randomUUID(),
      scope,
    });
  const joinIntent =
    status.membership === "approved"
      ? "leave"
      : status.membership === "pending"
        ? "withdraw"
        : "request";
  return (
    <>
      <GymEngagementForm
        key={`follow:${status.revision}`}
        save={change(status.following ? "unfollow" : "follow")}
        label={status.following ? "Unfollow" : "Follow"}
      />
      {status.membership === "pending" && (
        <span className="gym-membership-state">Request pending</span>
      )}
      {status.membership === "approved" && (
        <span className="gym-membership-state">Community member</span>
      )}
      <GymEngagementForm
        key={`join:${status.revision}`}
        save={change(joinIntent)}
        label={
          joinIntent === "leave"
            ? "Leave community"
            : joinIntent === "withdraw"
              ? "Withdraw request"
              : "Join community"
        }
      />
      <Link className="gym-action" href={contact}>
        <MessageSquare size={17} aria-hidden="true" /> Message
      </Link>
    </>
  );
}

const timestamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});

export function GymThreadPanel({
  id,
  member,
  scope,
  thread,
}: {
  id: string;
  member: string | null;
  scope: string;
  thread: Thread;
}) {
  return (
    <section
      className="gym-workspace-card"
      aria-label={`Conversation with ${thread.name}`}
    >
      <h2>{thread.owner ? thread.name : `Message ${thread.name}`}</h2>
      {thread.messages.length ? (
        <ol className="gym-private-messages">
          {thread.messages.map((entry) => (
            <li key={entry.id} data-own={entry.fromOwner === thread.owner}>
              <strong>
                {entry.fromOwner === thread.owner ? "You" : thread.name}
              </strong>
              <p>{entry.body}</p>
              <time dateTime={entry.createdAt}>
                {timestamp.format(new Date(entry.createdAt))}
              </time>
            </li>
          ))}
        </ol>
      ) : (
        <p>Ask the gym a question.</p>
      )}
      <GymEngagementForm
        key={thread.messages.at(-1)?.id ?? "first"}
        save={gymMessageAction.bind(null, {
          id,
          member,
          scope,
          request: randomUUID(),
        })}
        label="Send message"
        message
      />
    </section>
  );
}

export async function GymEngagementWorkspace({
  id,
  member,
}: {
  id: string;
  member: string | null;
}) {
  const [roster, inbox, selected] = await Promise.all([
    gymCommunityRoster(id),
    gymMessageInbox(id),
    member ? gymMessageThread(id, member) : null,
  ]);
  const members = roster.status === "authorized" ? roster.value.data : null;
  const contacts = inbox.status === "authorized" ? inbox.value.data : null;
  const selectedThread =
    selected?.status === "authorized" ? selected.value.data : null;
  const base = gymWorkspacePath("community");
  return (
    <div className="gym-workspace-stack">
      <section className="gym-workspace-card">
        <h2>Community requests</h2>
        {members === null ? (
          <p role="status">Community requests are temporarily unavailable.</p>
        ) : members.length ? (
          <ul className="gym-engagement-list">
            {members.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.name}</strong>
                {entry.membership === "pending" &&
                roster.status === "authorized" ? (
                  <div className="gym-actions">
                    {(["approve", "decline"] as const).map((intent) => (
                      <GymEngagementForm
                        key={`${intent}:${entry.revision}`}
                        label={intent === "approve" ? "Approve" : "Decline"}
                        save={gymCommunityAction.bind(null, {
                          id,
                          member: entry.id,
                          intent,
                          revision: entry.revision,
                          request: randomUUID(),
                          scope: roster.value.scope,
                        })}
                      />
                    ))}
                  </div>
                ) : (
                  <span>Community member</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>No community requests yet.</p>
        )}
      </section>
      <section className="gym-workspace-card">
        <h2>Messages</h2>
        {contacts === null ? (
          <p role="status">The gym inbox is temporarily unavailable.</p>
        ) : contacts.length ? (
          <ul className="gym-engagement-list">
            {contacts.map((contact) => (
              <li key={contact.id}>
                <Link
                  href={`${base}&member=${contact.id}#gym-thread`}
                  aria-current={contact.id === member ? "page" : undefined}
                >
                  {contact.name}
                </Link>
                <time dateTime={contact.lastAt}>
                  {timestamp.format(new Date(contact.lastAt))}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p>No messages yet.</p>
        )}
      </section>
      {member && (
        <div id="gym-thread">
          {selectedThread && selected?.status === "authorized" ? (
            <GymThreadPanel
              id={id}
              member={member}
              scope={selected.value.scope}
              thread={selectedThread}
            />
          ) : (
            <p role="status">This conversation is unavailable.</p>
          )}
        </div>
      )}
    </div>
  );
}
