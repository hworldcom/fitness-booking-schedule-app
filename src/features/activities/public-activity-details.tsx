import { gymMoney } from "@/domain/gym-workspace";
import type { GroupPriceMode } from "@/domain/group-sessions";
import { donationPrice } from "@/features/events/event-contract";

const dateLabel = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin",
  weekday: "short",
  day: "numeric",
  month: "short",
});
const timeLabel = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin",
  hour: "2-digit",
  minute: "2-digit",
});

export function PublicActivityTime({ startsAt }: { startsAt: string }) {
  const start = new Date(startsAt);
  return (
    <time dateTime={startsAt}>
      {dateLabel.format(start)} · {timeLabel.format(start)}
    </time>
  );
}

export function publicActivityPrice(
  priceCents: number,
  priceMode?: GroupPriceMode,
) {
  if (priceMode === "donation") return donationPrice(priceCents);
  return priceCents ? gymMoney(priceCents) : "Free";
}
