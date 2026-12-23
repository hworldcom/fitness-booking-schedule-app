import { isCanonicalUuid } from "@/domain/coach-bookings";

export type GymChatTarget = Readonly<{
  gymId: string;
  memberId: string | null;
}>;

export type GymChatContact = GymChatTarget &
  Readonly<{ name: string; lastAt: string }>;

export type GymChatHistory = Readonly<{
  owner: boolean;
  name: string;
  messages: readonly Readonly<{
    id: string;
    body: string;
    fromOwner: boolean;
    createdAt: string;
  }>[];
}>;

export function gymChatTarget(
  gym: string | string[] | undefined,
  member: string | string[] | undefined,
): GymChatTarget | null {
  if (
    typeof gym !== "string" ||
    !isCanonicalUuid(gym) ||
    (member !== undefined &&
      (typeof member !== "string" || !isCanonicalUuid(member)))
  )
    return null;
  return { gymId: gym.toLowerCase(), memberId: member?.toLowerCase() ?? null };
}

export function gymChatHref(gymId: string, memberId: string | null = null) {
  const search = new URLSearchParams({ gym: gymId });
  if (memberId) search.set("member", memberId);
  return `/messages?${search}`;
}
