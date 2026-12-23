import type { Metadata } from "next";
import { HowItWorksStory } from "@/features/public/how-it-works";

import "@/features/public/how-it-works.css";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "Discover gym and coach communities, join classes and events, or book private training. Run a gym or coach? Create your community on MovX.",
};

export default function Page() {
  return <HowItWorksStory />;
}
