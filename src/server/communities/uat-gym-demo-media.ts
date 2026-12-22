import "server-only";
import hosted from "../../../config/supabase-environments.json";
import { publicUatGymDemoImageUrl as photo } from "@/server/storage/profile-images";

const uatSupabase = `https://${hosted.dev.projectRef}.supabase.co`;

const demoGyms = new Map([
  [
    "52ff7493-c753-43b8-96eb-71a645d7c5e0",
    {
      avatar: photo("kreuzberg-avatar"),
      cover: photo("kreuzberg-cover"),
      classes: new Map([
        ["88685c67-e0c2-4995-b0cc-ab553592691b", photo("boxing-class")],
        ["5914eeb3-0893-4150-8a97-3b4f8443a133", photo("boxing-workshop")],
      ]),
    },
  ],
  [
    "26d97286-c66b-4e78-af84-0a80d92898c6",
    {
      avatar: photo("neukoelln-avatar"),
      cover: photo("neukoelln-cover"),
      classes: new Map([
        ["40df61d4-ce32-48ac-9bf0-5d3cc8aac823", photo("jiujitsu-class")],
        ["480bf4cf-e1dd-4de6-b0e0-e7e696f7b7b5", photo("jiujitsu-workshop")],
      ]),
    },
  ],
]);

// Gym media belongs to two public UAT fixtures until gyms have an owner upload flow.
export function uatGymDemoMedia(
  gymId: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  if (
    env.MOVX_HOSTED_ENVIRONMENT !== "dev" ||
    env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") !== "https://uat.movx.club" ||
    env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") !== uatSupabase
  ) {
    return null;
  }
  return demoGyms.get(gymId) ?? null;
}
