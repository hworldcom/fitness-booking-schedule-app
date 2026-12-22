import type { ActorSnapshot } from "@/auth/actor-contracts";
import type { AuthSessionSnapshot } from "@/auth/contracts";
import type { LocationMapPoint } from "@/location/contracts";

type Coordinates = Pick<LocationMapPoint, "latitude" | "longitude">;

export const BERLIN_SEARCH_ORIGIN: Coordinates = {
  latitude: 52.52,
  longitude: 13.405,
};

/** Reset the visit's device location when its account or dataset changes. */
export function exploreVisitScope(
  session: AuthSessionSnapshot,
  actor: ActorSnapshot,
) {
  if (session.status === "signed-in" && actor.status === "authorized")
    return `${actor.demoRun.slug}:${session.subject}`;
  if (session.status === "signed-out" && actor.status === "signed-out")
    return "guest";
  if (session.status === "disabled" && actor.status === "preview")
    return "preview";
  return `unverified:${session.status}:${session.status === "signed-in" ? session.subject : ""}`;
}

export function distanceInKm(from: Coordinates, to: Coordinates) {
  const radians = Math.PI / 180;
  const latitude = (to.latitude - from.latitude) * radians;
  const longitude = (to.longitude - from.longitude) * radians;
  const a =
    Math.sin(latitude / 2) ** 2 +
    Math.cos(from.latitude * radians) *
      Math.cos(to.latitude * radians) *
      Math.sin(longitude / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}
