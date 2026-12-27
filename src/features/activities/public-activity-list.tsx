import Link from "next/link";
import { CalendarDays, ChevronRight } from "lucide-react";
import { gymMoney } from "@/domain/gym-workspace";
import type { GroupPriceMode } from "@/domain/group-sessions";
import { donationPrice } from "@/features/events/event-contract";

type Activity = Readonly<{
  href: string;
  title: string;
  startsAt: string;
  place?: string;
  priceCents: number;
  priceMode?: GroupPriceMode;
}>;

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

export function PublicActivityList({ items }: { items: readonly Activity[] }) {
  return (
    <ul className="public-activity-list">
      {items.map((item) => (
        <li key={item.href}>
          <Link href={item.href} prefetch={false} className="public-activity-row">
            <CalendarDays size={20} aria-hidden="true" />
            <span className="public-activity-details">
              <strong>{item.title}</strong>
              <span>
                <PublicActivityTime startsAt={item.startsAt} />
                {item.place && <> · {item.place}</>}
              </span>
            </span>
            <span className="public-activity-price">
              {publicActivityPrice(item.priceCents, item.priceMode)}
            </span>
            <ChevronRight
              className="public-activity-arrow"
              size={16}
              aria-hidden="true"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
