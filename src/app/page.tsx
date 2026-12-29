import "./home-discovery.css";
import { ArrowRight, Smartphone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  legacyHomeDestination,
  type HomeSearchParams,
} from "@/features/coaches/home-marketplace-contract";
import {
  HomeStory,
  homeDiscoveryDescription,
} from "@/features/public/home-story";

export const metadata: Metadata = {
  title: "Discover what’s next in fitness & wellness",
  description: homeDiscoveryDescription,
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<HomeSearchParams>;
}) {
  const destination = legacyHomeDestination(await searchParams);
  if (destination) redirect(destination);
  return (
    <>
      <HomeStory />
      <section className="movx-app-section" aria-labelledby="home-app-title">
        <h2 id="home-app-title">
          <Link className="movx-app-link" href="/coming-soon/app">
            <span className="movx-app-icon">
              <Smartphone size={21} aria-hidden="true" />
            </span>
            <span>Get the app</span>
            <ArrowRight size={21} aria-hidden="true" />
          </Link>
        </h2>
      </section>
    </>
  );
}
