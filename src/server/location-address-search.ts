import "server-only";
import {
  buildGeoapifyFacilitySearchUrl,
  buildGeoapifyGeocodingUrl,
  parseGeoapifyResponse,
  resolveLocationSearchConfiguration,
} from "@/location/providers/geoapify";
import type { LocationCandidate } from "@/location/contracts";
import {
  locationProviderJson,
  type LocationProviderFailure,
} from "./location-provider-http";

export type LocationAddressSearchResult =
  | { status: "ready"; candidates: readonly LocationCandidate[] }
  | { status: "unavailable"; reason: LocationProviderFailure };
export type LocationAddressSearch = (
  query: string,
  signal: AbortSignal,
  kind?: LocationCandidate["kind"],
) => Promise<LocationAddressSearchResult>;
export function createLocationAddressSearch({
  key = () => process.env.GEOAPIFY_API_KEY,
  transport = fetch,
  now = Date.now,
}: {
  key?: () => string | undefined;
  transport?: typeof fetch;
  now?: () => number;
} = {}): LocationAddressSearch {
  let start = now(),
    count = 0,
    active = 0;
  return async (query, signal, kind = "place") => {
    if (signal.aborted) return { status: "unavailable", reason: "cancelled" };
    const config = resolveLocationSearchConfiguration(key());
    if (config.status !== "ready")
      return { status: "unavailable", reason: "configuration" };
    let url: URL;
    try {
      url =
        kind === "facility"
          ? buildGeoapifyFacilitySearchUrl(query, config.apiKey)
          : buildGeoapifyGeocodingUrl(query, config.apiKey);
    } catch {
      return { status: "unavailable", reason: "response" };
    }
    if (now() - start >= 60000) {
      start = now();
      count = 0;
    }
    if (count >= 20 || active >= 2)
      return { status: "unavailable", reason: "quota" };
    count++;
    active++;
    try {
      const response = await locationProviderJson(url, signal, transport);
      if (response.status !== "ready") return response;
      const raw = response.value;
      if (
        !raw ||
        typeof raw !== "object" ||
        !("features" in raw) ||
        !Array.isArray(raw.features)
      )
        return { status: "unavailable", reason: "response" };
      if (kind === "facility")
        return {
          status: "ready",
          candidates: parseGeoapifyResponse(raw, "facility"),
        };
      // A city/postcode match is not a proposed street address. Retain the
      // existing Berlin/Germany/coordinate validation in the shared parser.
      const features = raw.features.filter(
        (f) =>
          f &&
          typeof f === "object" &&
          f.properties &&
          typeof f.properties.street === "string" &&
          f.properties.street.trim() &&
          ["building", "street", "amenity"].includes(f.properties.result_type),
      );
      return {
        status: "ready",
        candidates: parseGeoapifyResponse({ ...raw, features }, "place"),
      };
    } catch {
      return { status: "unavailable", reason: "response" };
    } finally {
      active--;
    }
  };
}
export const searchLocationAddress = createLocationAddressSearch();
