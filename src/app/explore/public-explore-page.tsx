import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { calendarDate } from "@/domain/coach-calendar";
import { discoveryApplicationOrigin } from "@/server/discovery-pilot";
import { publicExplore } from "@/server/explore/service";
import { PublicExplore } from "@/features/public-explore/explore";
import {
  exploreFilters,
  exploreHref,
  canonicalExploreHref,
  discoveryExplorePaths,
  explorePaths,
  legacyCoachExploreHref,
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
  const paths = discoveryApplicationOrigin((await headers()).get("host"))
    ? discoveryExplorePaths
    : explorePaths;
  if (section === "activities") {
    const legacy = legacyCoachExploreHref(search, today, paths);
    if (legacy) redirect(legacy);
  }
  const filters = exploreFilters(search, section, today);
  const canonical = canonicalExploreHref(section, filters, search, paths);
  if (canonical) redirect(canonical);
  return (
    <PublicExplore
      key={exploreHref(section, { ...filters, layout: "cards" })}
      section={section}
      paths={paths}
      today={today}
      filters={filters}
      results={await publicExplore(section, filters, today)}
    />
  );
}
