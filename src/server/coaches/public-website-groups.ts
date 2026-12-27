import "server-only";
import type {
  CoachPublicGroupDate,
  CoachPublicGroups,
} from "@/coaches/public-website";
import type {
  GroupCursor,
  GroupPage,
  GroupSession,
} from "@/domain/group-sessions";
import { isCoachGroupClass } from "@/domain/group-sessions";

/** Match events for the exact coach inside the authorized directory.
 * A bounded, incomplete scan cannot establish that the schedule is empty. */
export async function loadCoachPublicGroups(
  slug: string,
  read: (after: GroupCursor | null) => Promise<GroupPage<GroupSession> | null>,
): Promise<CoachPublicGroups> {
  let after: GroupCursor | null = null;
  const seen = new Set<string>();
  const sessions = new Map<string, CoachPublicGroupDate>();
  try {
    for (let page = 0; page < 20; page++) {
      const result = await read(after);
      if (!result) return { status: "unavailable" };
      for (const session of result.items) {
        if (session.coach.slug !== slug || isCoachGroupClass(session)) continue;
        if (sessions.has(session.slug)) continue;
        sessions.set(session.slug, {
          id: session.id,
          slug: session.slug,
          audience: session.audience,
          startsAt: session.startsAt,
          endsAt: session.endsAt,
          title: session.title,
          discipline: session.discipline,
          intendedLevel: session.intendedLevel,
          priceCents: session.priceCents,
          ...(session.priceMode ? { priceMode: session.priceMode } : {}),
          currency: session.currency,
          venue: { name: session.venue.name, label: session.venue.label },
        });
      }
      const ordered = [...sessions.values()].sort(
        (a, b) =>
          Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
          a.slug.localeCompare(b.slug),
      );
      // Finish the time slot before returning results so ties sort consistently.
      if (
        !result.nextCursor ||
        (ordered[5] &&
          Date.parse(ordered[5].startsAt) < Date.parse(result.nextCursor.at))
      )
        return { status: "ready", sessions: ordered.slice(0, 6) };
      const key = JSON.stringify(result.nextCursor);
      if (seen.has(key)) return { status: "unavailable" };
      seen.add(key);
      after = result.nextCursor;
    }
  } catch {
    /* Optional group read must not hide a verified profile. */
  }
  return { status: "unavailable" };
}
