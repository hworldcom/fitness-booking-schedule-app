import { randomUUID } from "node:crypto";
import Link from "next/link";
import { MessageSquare, Plus, UsersRound } from "lucide-react";
import { gymCommunityAction } from "@/app/gym-workspace/engagement-actions";
import { signInHref } from "@/auth/return-to";
import { gymCommunityPath } from "@/domain/gym-community";
import { gymWorkspacePath } from "@/domain/gym-workspace";
import { gymChatHref } from "@/domain/gym-chat";
import {
  gymCommunityRoster,
  gymCommunityStatus,
  type GymCommunityIntent,
} from "@/server/communities/gym-engagement";
import { GymEngagementForm } from "@/features/communities/gym-engagement-forms";

export async function GymProfileEngagement({ id }: { id: string }) {
  const result = await gymCommunityStatus(id);
  const contact = gymChatHref(id);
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

export async function GymEngagementWorkspace({ id }: { id: string }) {
  const roster = await gymCommunityRoster(id);
  const members = roster.status === "authorized" ? roster.value.data : null;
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
    </div>
  );
}
