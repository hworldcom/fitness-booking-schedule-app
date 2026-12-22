import type { ReactNode } from "react";
import { ExploreLocationProvider } from "@/features/public-explore/location-picker";

export default function ExploreLayout({ children }: { children: ReactNode }) {
  return <ExploreLocationProvider>{children}</ExploreLocationProvider>;
}
