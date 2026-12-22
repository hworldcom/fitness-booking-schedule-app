export type MembershipCommand = Readonly<{
  intent: "request" | "withdraw" | "leave" | "follow" | "unfollow";
  revision: number;
  operationId: string;
  scope: string;
}>;

export type CommunityRequestStatus = "pending" | "declined" | null;

export type CoachCommunityMembership =
  | Readonly<{
      status: "ready";
      member: boolean;
      requestStatus: CommunityRequestStatus;
      revision: number;
      following: boolean;
      followRevision: number;
      followOperationId: string;
      scope: string;
      operationId: string;
    }>
  | Readonly<{
      status:
        | "signed-out"
        | "forbidden"
        | "conflict"
        | "unavailable"
        | "owner"
        | "preview";
    }>;

export const COMMUNITY_COACH_SLUG = /^[a-z0-9][a-z0-9-]{0,95}$/;
const COMMAND_ID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function parseCommunityMembershipForm(form: FormData) {
  const keys = ["slug", "intent", "revision", "operationId", "scope"] as const;
  if (
    [...form.keys()].some(
      (key) =>
        !key.startsWith("$ACTION_") && !keys.some((allowed) => allowed === key),
    )
  )
    return null;
  if (!keys.every((key) => form.getAll(key).length === 1)) return null;
  const slug = form.get("slug"),
    intent = form.get("intent"),
    revision = form.get("revision"),
    operationId = form.get("operationId"),
    scope = form.get("scope");
  if (
    typeof slug !== "string" ||
    !COMMUNITY_COACH_SLUG.test(slug) ||
    (intent !== "request" &&
      intent !== "withdraw" &&
      intent !== "leave" &&
      intent !== "follow" &&
      intent !== "unfollow") ||
    typeof revision !== "string" ||
    !/^\d{1,10}$/.test(revision) ||
    Number(revision) >= 2147483647 ||
    typeof operationId !== "string" ||
    !COMMAND_ID.test(operationId) ||
    typeof scope !== "string" ||
    !/^[a-f0-9]{64}$/.test(scope)
  )
    return null;
  return {
    slug,
    command: { intent, revision: Number(revision), operationId, scope },
  } satisfies { slug: string; command: MembershipCommand };
}

export function communityPageCursor(value: string | string[] | undefined) {
  if (value === undefined) return null;
  return typeof value === "string" && COMMAND_ID.test(value) ? value : false;
}

type CommunityMemberRow = Readonly<{ id: string; name: string }>;
type JoinedCommunityRow = Readonly<{
  id: string;
  slug: string;
  name: string | null;
  revision: number;
}>;

export type CommunityDirectoryPage<Item> = Readonly<{
  items: readonly Item[];
  nextCursor: string | null;
}>;

export function parseCommunityMemberPage(value: unknown) {
  return parseCommunityDirectoryPage(
    value,
    (item): CommunityMemberRow | null =>
      typeof item.id === "string" &&
      COMMAND_ID.test(item.id) &&
      typeof item.name === "string" &&
      item.name.length > 0
        ? { id: item.id, name: item.name }
        : null,
  );
}

export function parseJoinedCommunityPage(value: unknown) {
  return parseCommunityDirectoryPage(
    value,
    (item): JoinedCommunityRow | null =>
      typeof item.id === "string" &&
      COMMAND_ID.test(item.id) &&
      typeof item.slug === "string" &&
      COMMUNITY_COACH_SLUG.test(item.slug) &&
      (item.name === null ||
        (typeof item.name === "string" && item.name.length > 0)) &&
      typeof item.revision === "number" &&
      Number.isSafeInteger(item.revision) &&
      item.revision > 0 &&
      item.revision < 2147483647
        ? {
            id: item.id,
            slug: item.slug,
            name: item.name,
            revision: item.revision,
          }
        : null,
  );
}

function parseCommunityDirectoryPage<Item extends { id: string }>(
  value: unknown,
  parseItem: (row: Record<string, unknown>) => Item | null,
): CommunityDirectoryPage<Item> {
  const page = value as { items?: unknown; nextCursor?: unknown } | null;
  if (!Array.isArray(page?.items) || page.items.length > 20)
    throw new Error("Invalid community page.");
  const items = page.items.map((row) => {
    const item =
      row && typeof row === "object" && !Array.isArray(row)
        ? parseItem(row)
        : null;
    if (!item) throw new Error("Invalid community item.");
    return item;
  });
  const nextCursor = page.nextCursor;
  if (
    items.some(({ id }, index) => index > 0 && id <= items[index - 1].id) ||
    (nextCursor !== null &&
      (items.length !== 20 || nextCursor !== items.at(-1)?.id))
  )
    throw new Error("Invalid community cursor.");
  return { items, nextCursor } as CommunityDirectoryPage<Item>;
}

export type CommunityDecision = Readonly<{
  memberId: string;
  intent: "approve" | "decline";
  revision: number;
  operationId: string;
  scope: string;
}>;

export function parseCommunityDecisionForm(
  form: FormData,
): CommunityDecision | null {
  const keys = [
    "memberId",
    "intent",
    "revision",
    "operationId",
    "scope",
  ] as const;
  if (
    Array.from(form.keys()).some(
      (key) =>
        !key.startsWith("$ACTION_") && !keys.some((allowed) => allowed === key),
    ) ||
    !keys.every((key) => form.getAll(key).length === 1)
  )
    return null;
  const memberId = form.get("memberId"),
    intent = form.get("intent"),
    revision = form.get("revision"),
    operationId = form.get("operationId"),
    scope = form.get("scope");
  if (
    typeof memberId !== "string" ||
    !COMMAND_ID.test(memberId) ||
    (intent !== "approve" && intent !== "decline") ||
    typeof revision !== "string" ||
    !/^[1-9]\d{0,9}$/.test(revision) ||
    Number(revision) >= 2147483647 ||
    typeof operationId !== "string" ||
    !COMMAND_ID.test(operationId) ||
    typeof scope !== "string" ||
    !/^[a-f0-9]{64}$/.test(scope)
  )
    return null;
  return { memberId, intent, revision: Number(revision), operationId, scope };
}

export function parseCommunityRequestPage(value: unknown) {
  return parseCommunityDirectoryPage(
    value,
    (item): (CommunityMemberRow & { revision: number }) | null =>
      typeof item.id === "string" &&
      COMMAND_ID.test(item.id) &&
      typeof item.name === "string" &&
      item.name.length > 0 &&
      typeof item.revision === "number" &&
      Number.isSafeInteger(item.revision) &&
      item.revision > 0 &&
      item.revision < 2147483647
        ? { id: item.id, name: item.name, revision: item.revision }
        : null,
  );
}
