import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { calendarDate } from "@/domain/coach-calendar";
import { PublicExplorePage } from "@/app/explore/public-explore-page";
import { legacyCoachExploreHref, type ExploreQuery } from "@/explore/contracts";

export const metadata: Metadata = {
  title: "Explore classes and events",
  description: "Discover private training, group classes and events in Berlin.",
};

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<ExploreQuery>;
}) {
  const search = await searchParams;
  const destination = legacyCoachExploreHref(search, calendarDate(new Date()));
  if (destination) redirect(destination);
  return <PublicExplorePage section="activities" search={search} />;
}
