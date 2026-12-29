import type { Metadata } from "next";
import { PublicExplorePage } from "@/app/explore/public-explore-page";
import type { ExploreQuery } from "@/explore/contracts";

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
  return <PublicExplorePage section="activities" search={await searchParams} />;
}
