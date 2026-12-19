import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  legacyHomeDestination,
  type HomeSearchParams,
} from "@/features/coaches/home-marketplace-contract";
import { HomeStory } from "@/features/public/home-story";

export const metadata: Metadata = {
  title: "Discover what’s next in fitness & wellness",
  description: "Book private training and find events near you.",
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<HomeSearchParams>;
}) {
  const destination = legacyHomeDestination(await searchParams);
  if (destination) redirect(destination);
  return <HomeStory />;
}
