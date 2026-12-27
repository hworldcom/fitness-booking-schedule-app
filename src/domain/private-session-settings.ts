export type PrivateSessionSettings = Readonly<{
  startsAt: string | null;
  priceMode: "request" | "free" | "paid" | "donation";
  amountCents: number | null;
  totalCapacity: number | null;
}>;

export const DEFAULT_PRIVATE_SESSION_SETTINGS: PrivateSessionSettings = {
  startsAt: null,
  priceMode: "request",
  amountCents: null,
  totalCapacity: null,
};

const maximumInteger = 2_147_483_647;
const canonicalInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/;

export function parsePrivateSessionSettings(
  input: unknown,
): PrivateSessionSettings | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { startsAt, priceMode, amountCents, totalCapacity } = input as Record<
    string,
    unknown
  >;
  if (Object.keys(input).length !== 4) return null;
  if (startsAt !== null) {
    if (typeof startsAt !== "string" || !canonicalInstant.test(startsAt))
      return null;
    const time = Date.parse(startsAt);
    if (
      !Number.isFinite(time) ||
      time % 900_000 !== 0 ||
      new Date(time).toISOString() !== startsAt
    )
      return null;
  }
  if (
    totalCapacity !== null &&
    (typeof totalCapacity !== "number" ||
      !Number.isInteger(totalCapacity) ||
      totalCapacity < 1 ||
      totalCapacity > maximumInteger)
  )
    return null;
  if (priceMode === "paid" || priceMode === "donation") {
    if (
      typeof amountCents !== "number" ||
      !Number.isInteger(amountCents) ||
      amountCents < (priceMode === "paid" ? 1 : 0) ||
      amountCents > maximumInteger
    )
      return null;
  } else if (
    (priceMode !== "request" && priceMode !== "free") ||
    amountCents !== null
  ) {
    return null;
  }
  return { startsAt, priceMode, amountCents, totalCapacity };
}

const euro = new Intl.NumberFormat("en-IE", {
  style: "currency",
  currency: "EUR",
});

export function privateSessionPriceLabel(settings: PrivateSessionSettings) {
  switch (settings.priceMode) {
    case "free":
      return "Free";
    case "paid":
      return euro.format((settings.amountCents ?? 0) / 100) + " per session";
    case "donation":
      return settings.amountCents
        ? "Donation from " + euro.format(settings.amountCents / 100)
        : "Optional donation";
    default:
      return "Price on request";
  }
}
