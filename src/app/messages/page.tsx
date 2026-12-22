import type { Metadata } from "next";
import Link from "next/link";
import { signInHref } from "@/auth/return-to";
import { protectedPageAccess } from "@/server/authorization/page-access";
import { ChatUnavailable } from "@/features/messages/chat-unavailable";
import { Mailbox } from "@/features/messages/mailbox";
import { GymChatThread } from "@/features/messages/gym-chat-thread";
import { gymChatHref, gymChatTarget } from "@/domain/gym-chat";
import { currentGymChats } from "@/server/communities/gym-engagement";
import "@/features/messages/messages.css";
export const metadata: Metadata = { title: "Messages" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    coach?: string;
    conversation?: string;
    pair?: string;
    gym?: string | string[];
    member?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const gym = gymChatTarget(params.gym, params.member);
  const query = new URLSearchParams();
  if (params.coach) query.set("coach", params.coach);
  if (params.conversation) query.set("conversation", params.conversation);
  if (params.pair) query.set("pair", params.pair);
  const destination = gym
    ? gymChatHref(gym.gymId, gym.memberId)
    : `/messages${query.size ? "?" + query : ""}`;
  const access = await protectedPageAccess(destination);
  if (access.status === "unavailable")
    return <ChatUnavailable href={destination} />;
  if (access.status === "preview")
    return (
      <section className="protected-access-state">
        <h1>Messages</h1>
        <p>Sign in to message a coach or gym.</p>
        <Link className="button dark" href={signInHref(destination)}>
          Sign in to message
        </Link>
      </section>
    );
  const chats = await currentGymChats(gym);
  const context =
    chats.status === "authorized" && chats.value.actorIdentity
      ? {
          subject: chats.actor.authUserId,
          actorIdentity: chats.value.actorIdentity,
        }
      : undefined;
  const thread =
    chats.status === "authorized" ? chats.value.data?.thread : null;
  return (
    <Mailbox
      pairId={gym ? undefined : params.pair}
      coachId={gym ? undefined : params.coach}
      conversationId={gym ? undefined : params.conversation}
      gymChats={{
        context,
        contacts:
          context && chats.status === "authorized"
            ? (chats.value.data?.contacts ?? null)
            : null,
        selection: gym
          ? {
              target: gym,
              content:
                context && thread && chats.status === "authorized" ? (
                  <GymChatThread
                    target={gym}
                    thread={thread}
                    scope={chats.value.scope}
                  />
                ) : context ? (
                  <p className="mailbox-error" role="status">
                    This gym conversation is unavailable.
                  </p>
                ) : (
                  <ChatUnavailable href={destination} headingLevel={2} />
                ),
            }
          : undefined,
      }}
    />
  );
}
