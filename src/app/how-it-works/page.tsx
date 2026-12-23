import type { Metadata } from "next";
import { AthleteGuide } from "@/features/public/how-it-works";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "Find gyms and coaches, reserve classes and events, and keep track of your training bookings on MovX.",
};

export default function Page() {
  return <AthleteGuide />;
}
