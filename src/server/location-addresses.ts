import "server-only";
import { createHash } from "node:crypto";
import { locationProviderJson } from "./location-provider-http";
import { resolveLocationSearchConfiguration } from "@/location/providers/geoapify";
import {
  buildGeoapifyReverseUrl,
  parseGeoapifyReverse,
  validLocationPin,
  type LocationPin,
  type ApproximateAddress,
} from "@/location/providers/reverse-geocoding";

export type LocationAddressResult =
  | Readonly<{ status: "approximate"; address: ApproximateAddress }>
  | Readonly<{ status: "not-found" }>
  | Readonly<{
      status: "unavailable";
      reason: "configuration" | "quota" | "provider" | "response" | "cancelled";
    }>;
export type LocationAddressLookup = (
  pin: LocationPin,
  signal: AbortSignal,
) => Promise<LocationAddressResult>;

// This disposable cache stores no actor/label/transcript or database authority.
// Callers must resolve and recheck currently owned pins around every lookup.
export function createLocationAddressLookup({
  key = () => process.env.GEOAPIFY_API_KEY,
  transport = fetch,
  now = Date.now,
  timeoutMs = 4000,
}: {
  key?: () => string | undefined;
  transport?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
} = {}): LocationAddressLookup {
  const cache = new Map<
    string,
    { expires: number; promise: Promise<LocationAddressResult> }
  >();
  let windowStart = now(),
    starts = 0,
    active = 0;
  return async (pin, signal) => {
    if (signal.aborted) return { status: "unavailable", reason: "cancelled" };
    const config = resolveLocationSearchConfiguration(key());
    if (config.status !== "ready")
      return { status: "unavailable", reason: "configuration" };
    if (!validLocationPin(pin))
      return { status: "unavailable", reason: "response" };
    const clock = now();
    for (const [id, item] of cache) if (item.expires <= clock) cache.delete(id);
    const id =
      createHash("sha256").update(config.apiKey).digest("hex") +
      ":" +
      pin.latitude +
      ":" +
      pin.longitude;
    const cached = cache.get(id);
    if (cached) {
      return new Promise<LocationAddressResult>((resolve) => {
        const aborted = () =>
          resolve({ status: "unavailable", reason: "cancelled" });
        signal.addEventListener("abort", aborted, { once: true });
        void cached.promise.then((result) => {
          signal.removeEventListener("abort", aborted);
          resolve(
            signal.aborted
              ? { status: "unavailable", reason: "cancelled" }
              : result,
          );
        });
      });
    }
    if (clock - windowStart >= 60000) {
      windowStart = clock;
      starts = 0;
    }
    // No retries or paid upgrade: bound request pressure even for model mistakes.
    if (starts >= 20 || active >= 2)
      return { status: "unavailable", reason: "quota" };
    starts++;
    active++;
    const work = async (): Promise<LocationAddressResult> => {
      const response = await locationProviderJson(
        buildGeoapifyReverseUrl(pin, config.apiKey),
        signal,
        transport,
        timeoutMs,
      );
      if (response.status !== "ready") return response;
      try {
        const address = parseGeoapifyReverse(response.value, pin);
        return address
          ? { status: "approximate", address }
          : { status: "not-found" };
      } catch {
        return { status: "unavailable", reason: "response" };
      }
    };

    // Pending reads share one request. Failed/cancelled work never becomes a
    // successful negative cache entry; brief errors can be retried shortly.
    const entry: { expires: number; promise: Promise<LocationAddressResult> } =
      {
        expires: clock + 30000,
        promise: work()
          .then((result) => {
            entry.expires =
              now() +
              (result.status === "approximate"
                ? 86400000
                : result.status === "not-found"
                  ? 300000
                  : 15000);
            if (
              result.status === "unavailable" &&
              result.reason === "cancelled"
            )
              cache.delete(id);
            return result;
          })
          .finally(() => {
            active--;
          }),
      };
    if (cache.size >= 512) cache.delete(cache.keys().next().value!);
    cache.set(id, entry);
    return entry.promise;
  };
}
export const lookupLocationAddress = createLocationAddressLookup();
