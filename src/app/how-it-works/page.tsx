import type { Metadata } from "next";
import { HowItWorksStory } from "@/features/public/how-it-works";

import "@/features/public/how-it-works.css";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "Learn how to find private coaching, join a group class and manage your bookings on MovX.",
};

export default function Page() {
  return <HowItWorksStory />;
}
