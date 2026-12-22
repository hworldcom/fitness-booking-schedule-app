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

/** Existing public authority owns eligibility. Scan bounded public pages, then match the exact coach.
 * A bounded/incomplete scan is unavailable, never a false claim that this coach has no groups. */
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
        if (session.coach.slug !== slug) continue;
        for (const date of session.seriesDates ?? [session]) {
          if (sessions.has(date.slug)) continue;
          sessions.set(date.slug, {
            slug: date.slug,
            startsAt: date.startsAt,
            endsAt: date.endsAt,
            title: session.title,
            discipline: session.discipline,
            intendedLevel: session.intendedLevel,
            priceCents: session.priceCents,
            currency: session.currency,
            venue: { name: session.venue.name, label: session.venue.label },
          });
        }
      }
      const ordered = [...sessions.values()].sort(
        (a, b) =>
          Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
          a.slug.localeCompare(b.slug),
      );
      // A later series can contribute dates before the sixth current result.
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
