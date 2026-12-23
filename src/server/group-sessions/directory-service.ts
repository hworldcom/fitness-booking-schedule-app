import "server-only";
import {
  isCoachGroupClass,
  parseGroupSessionResult,
} from "@/domain/group-sessions";
import type { EventCardPresentation } from "@/domain/event-banners";
import { eventListQuery, eventQueryKey } from "@/events/queries";
import type { EventFilters, EventDirectoryPage } from "@/events/contracts";
import { publicGroupSessions } from "./service";
import { publicEventPresentations } from "./banner-service";

export async function publicEventDirectory(
  filters: EventFilters,
  {
    includeCommunity = true,
    eventsOnly = false,
  }: {
    includeCommunity?: boolean;
    eventsOnly?: boolean;
  } = {},
): Promise<EventDirectoryPage | { status: "unavailable" }> {
  try {
    const result = await publicGroupSessions(
      eventListQuery(filters),
      includeCommunity,
    );
    if (result.status !== "ready") return { status: "unavailable" };
    const rawPage = parseGroupSessionResult("public-list", result.value);
    const page = eventsOnly
      ? {
          ...rawPage,
          items: rawPage.items.filter((item) => !isCoachGroupClass(item)),
        }
      : rawPage;
    const publicItems = page.items.filter(
      (item) => item.audience !== "community",
    );
    const media = await publicEventPresentations(
      publicItems.map((item) => item.id),
    );
    if (media.status !== "ready") return { status: "unavailable" };
    // A session can cease being public between the two authoritative reads.
    // Fail this batch so a missing item cannot corrupt the fixed-size cursor contract.
    if (publicItems.some((item) => !media.presentations.has(item.id)))
      return { status: "unavailable" };
    const presentations = new Map<string, EventCardPresentation>(
      media.presentations,
    );
    for (const item of page.items) {
      if (item.audience !== "community") continue;
      presentations.set(item.id, {
        coachHref: `/coaches/${item.coach.slug}`,
        portraitUrl: null,
        coachBanner: null,
        eventBanner: null,
      });
    }
    return {
      status: "ready",
      queryKey: eventQueryKey(filters),
      page,
      presentations: Object.fromEntries(presentations),
    };
  } catch {
    return { status: "unavailable" };
  }
}
