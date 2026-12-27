import { redirect } from "next/navigation";
import { calendarDate } from "@/domain/coach-calendar";
import { publicExplore } from "@/server/explore/service";
import { PublicExplore } from "@/features/public-explore/explore";
import {
  exploreFilters,
  exploreHref,
  canonicalExploreHref,
  type ExploreQuery,
  type ExploreSection,
} from "@/explore/contracts";
import "@/features/activities/discovery-cards.css";
import "@/features/public-explore/explore.css";

export async function PublicExplorePage({
  section,
  search,
}: {
  section: ExploreSection;
  search: ExploreQuery;
}) {
  const today = calendarDate(new Date());
  const filters = exploreFilters(search, section, today);
  const canonical = canonicalExploreHref(section, filters, search);
  if (canonical) redirect(canonical);
  return (
    <PublicExplore
      key={exploreHref(section, { ...filters, layout: "cards" })}
      section={section}
      today={today}
      filters={filters}
      results={await publicExplore(section, filters, today)}
    />
  );
}
