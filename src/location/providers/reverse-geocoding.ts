import { resolveLocationSearchConfiguration } from "./geoapify";

export type LocationPin = Readonly<{ latitude: number; longitude: number }>;
export type ApproximateAddress = Readonly<{
  address: string;
  houseNumberAvailable: boolean;
  distanceMeters: number;
}>;

export function validLocationPin(point: LocationPin) {
  return (
    Number.isFinite(point.latitude) &&
    Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) &&
    Math.abs(point.longitude) <= 180
  );
}

export function buildGeoapifyReverseUrl(point: LocationPin, key: string) {
  const config = resolveLocationSearchConfiguration(key);
  if (!validLocationPin(point) || config.status !== "ready")
    throw new Error("Invalid address lookup configuration.");
  const url = new URL("https://api.geoapify.com/v1/geocode/reverse");
  url.searchParams.set("lat", String(point.latitude));
  url.searchParams.set("lon", String(point.longitude));
  url.searchParams.set("apiKey", config.apiKey);
  url.searchParams.set("format", "json");
  url.searchParams.set("lang", "en");
  url.searchParams.set("limit", "1");
  return url;
}
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const part = (v: unknown, max = 120) =>
  typeof v === "string" &&
  v.trim().length <= max &&
  !/[<>`\u0000-\u001f\u007f]/u.test(v)
    ? v.trim()
    : "";
function distance(a: LocationPin, b: LocationPin) {
  const rad = (n: number) => (n * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

// A nearest result is an approximation, never a coach-confirmed venue address.
// Ignore free-form provider prose; use bounded structured address components.
export function parseGeoapifyReverse(
  value: unknown,
  pin: LocationPin,
): ApproximateAddress | null {
  if (!validLocationPin(pin) || !record(value) || !Array.isArray(value.results))
    throw new Error("Invalid address lookup response.");
  if (!value.results.length) return null;
  const row: unknown = value.results[0];
  if (
    !record(row) ||
    typeof row.lat !== "number" ||
    typeof row.lon !== "number" ||
    !validLocationPin({ latitude: row.lat, longitude: row.lon })
  )
    throw new Error("Invalid address lookup response.");
  const street = part(row.street),
    house = part(row.housenumber, 40),
    city = part(row.city),
    postcode = part(row.postcode, 24),
    country = part(row.country, 80);
  const meters = distance(pin, { latitude: row.lat, longitude: row.lon });
  if (
    !street ||
    !["building", "amenity", "street"].includes(String(row.result_type)) ||
    !city ||
    !country ||
    meters > 250 ||
    (typeof row.distance === "number" &&
      (!Number.isFinite(row.distance) ||
        row.distance < 0 ||
        row.distance > 250))
  )
    return null;
  const address = [
    street + (house ? " " + house : ""),
    [postcode, city].filter(Boolean).join(" "),
    country,
  ].join(", ");
  if (address.length > 400) return null;
  return {
    address,
    houseNumberAvailable: !!house,
    distanceMeters: Math.round(meters),
  };
}
