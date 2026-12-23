import {
  parseGroupSessionCommand,
  parsePublicGroupQuery,
  type GroupCursor,
} from "@/domain/group-sessions";
import type { EventDirectory, EventSearch } from "./contracts";
import { parseEventFilters } from "./queries";

export function eventIdFromSlug(slug: string): string | null {
  if (!parsePublicGroupQuery({ action: "detail", args: { slug } })) return null;
  const hex = slug.slice(6);
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return parseGroupSessionCommand({ action: "detail", args: { id } })
    ? id
    : null;
}

export function parseParticipationForm(form: FormData) {
  const keys = ["intent", "sessionId", "registrationId", "actorScope"] as const;
  if (keys.some((key) => form.getAll(key).length !== 1)) return null;
  const intent = form.get("intent"),
    scope = form.get("actorScope");
  if (
    (intent !== "join" && intent !== "withdraw") ||
    typeof scope !== "string" ||
    scope.length > 160 ||
    !/^[a-f0-9:-]+$/i.test(scope) ||
    scope.length < 100
  )
    return null;
  const command = parseGroupSessionCommand({
    action: intent,
    args: {
      id: form.get("sessionId"),
      registrationId: form.get("registrationId"),
    },
  });
  return command?.action === "join" || command?.action === "withdraw"
    ? { command, scope }
    : null;
}

export function parseEventDirectory(
  search: EventSearch,
): EventDirectory | null {
  const { view, ...core } = search;
  if (view !== undefined && view !== "list" && view !== "map") return null;
  const filters = parseEventFilters(core);
  return filters
    ? { filters, view: view ?? "list", explicitView: view !== undefined }
    : null;
}

// Keep database microseconds when comparing cursor positions, including offsets.
function instantMicros(at: string) {
  const fraction = at.match(/\.(\d{1,6})/)?.[1] ?? "";
  return (
    BigInt(Date.parse(at)) * BigInt(1000) +
    BigInt(fraction.padEnd(6, "0").slice(3))
  );
}

export function compareEventCursors(a: GroupCursor, b: GroupCursor) {
  const timeA = instantMicros(a.at),
    timeB = instantMicros(b.at);
  return timeA < timeB ? -1 : timeA > timeB ? 1 : a.id.localeCompare(b.id);
}
