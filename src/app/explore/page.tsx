import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CoachDirectory } from "@/features/coaches/coach-discovery";
import {
  canonicalCoachExploreView,
  coachDirectoryHref,
  isCanonicalCoachDirectorySearch,
  normalizeCoachExploreView,
  normalizeCoachExploreFilters,
} from "@/features/coaches/marketplace-search-contract";
import { publicCoachDirectory } from "@/server/coaches/service";
import { resolveLocationSearchConfiguration } from "@/location";
import { PublicExplorePage } from "@/app/explore/public-explore-page";
import { isLegacyExploreQuery } from "@/explore/contracts";

export const metadata: Metadata = {
  title: "Explore classes and events",
  description: "Discover private training, group classes and events in Berlin.",
};

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const rawSearchParams = await searchParams;
  if (!isLegacyExploreQuery(rawSearchParams)) {
    return <PublicExplorePage section="activities" search={rawSearchParams} />;
  }
  const filters = normalizeCoachExploreFilters(rawSearchParams);
  const explicitView = canonicalCoachExploreView(rawSearchParams);
  if (
    !isCanonicalCoachDirectorySearch(rawSearchParams, filters, explicitView)
  ) {
    redirect(coachDirectoryHref(filters, {}, explicitView ?? "list"));
  }
  return (
    <CoachDirectory
      state={await publicCoachDirectory(filters)}
      view={normalizeCoachExploreView(rawSearchParams)}
      searchView={explicitView}
      locationSearchConfiguration={resolveLocationSearchConfiguration(
        process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY,
      )}
    />
  );
}
