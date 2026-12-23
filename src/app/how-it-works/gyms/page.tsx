import type { Metadata } from "next";
import { HostGuide } from "@/features/public/how-it-works";

export const metadata: Metadata = {
  title: "For gyms & studios",
  description:
    "Publish classes and events, manage reservations and grow your gym community on MovX.",
};

export default function Page() {
  return <HostGuide audience="gyms" />;
}
