import type { Metadata } from "next";
import { HostGuide } from "@/features/public/how-it-works";

export const metadata: Metadata = {
  title: "For coaches",
  description:
    "Share your coaching booking page, offer private training and events, and manage your community on MovX.",
};

export default function Page() {
  return <HostGuide audience="coaches" />;
}
