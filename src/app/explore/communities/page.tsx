import type { Metadata } from "next";
import { PublicExplorePage } from "@/app/explore/public-explore-page";
import type { ExploreQuery } from "@/explore/contracts";

export const metadata: Metadata = {
  title: "Explore communities",
  description: "Discover coaches and training communities in Berlin.",
};
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<ExploreQuery>;
}) {
  return (
    <PublicExplorePage section="communities" search={await searchParams} />
  );
}
