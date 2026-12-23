import Link from "next/link";
import { CalendarDays, ChevronRight } from "lucide-react";
import { gymMoney } from "@/domain/gym-workspace";

type Activity = Readonly<{
  href: string;
  title: string;
  startsAt: string;
  place?: string;
  priceCents: number;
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

export function PublicActivityList({ items }: { items: readonly Activity[] }) {
  return (
    <ul className="public-activity-list">
      {items.map((item) => {
        const start = new Date(item.startsAt);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              prefetch={false}
              className="public-activity-row"
            >
              <CalendarDays size={20} aria-hidden="true" />
              <span className="public-activity-details">
                <strong>{item.title}</strong>
                <span>
                  <time dateTime={item.startsAt}>
                    {dateLabel.format(start)} · {timeLabel.format(start)}
                  </time>
                  {item.place && <> · {item.place}</>}
                </span>
              </span>
              <span className="public-activity-price">
                {item.priceCents ? gymMoney(item.priceCents) : "Free"}
              </span>
              <ChevronRight
                className="public-activity-arrow"
                size={16}
                aria-hidden="true"
              />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
