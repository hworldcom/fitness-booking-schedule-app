import type { Metadata } from "next";
import { AthleteGuide } from "@/features/public/how-it-works";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "Find a class or event to try, or discover a gym or coach that suits how you like to train. Book a session and follow their community on MovX.",
};

export default function Page() {
  return <AthleteGuide />;
}
