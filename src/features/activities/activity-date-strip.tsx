"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function ActivityDateStrip({
  dates,
  selected,
}: {
  dates: readonly { date: string; label: string; href: string }[];
  selected: string;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLAnchorElement>(null);
  const [edges, setEdges] = useState({ earlier: false, later: false });

  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const activeDate = current.current;
    if (activeDate) {
      const bounds = element.getBoundingClientRect();
      const selectedBounds = activeDate.getBoundingClientRect();
      if (selectedBounds.left < bounds.left) {
        element.scrollLeft += selectedBounds.left - bounds.left - 4;
      } else if (selectedBounds.right > bounds.right) {
        element.scrollLeft += selectedBounds.right - bounds.right + 4;
      }
    }
    const updateEdges = () => {
      const earlier = element.scrollLeft > 1;
      const later =
        element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      setEdges((before) =>
        before.earlier === earlier && before.later === later
          ? before
          : { earlier, later },
      );
    };
    const resize = new ResizeObserver(updateEdges);
    resize.observe(element);
    element.addEventListener("scroll", updateEdges, { passive: true });
    updateEdges();
    return () => {
      resize.disconnect();
      element.removeEventListener("scroll", updateEdges);
    };
  }, [selected, dates.length]);

  function scroll(direction: -1 | 1) {
    const element = strip.current;
    if (!element || !(direction === -1 ? edges.earlier : edges.later)) return;
    element.scrollBy({ left: direction * element.clientWidth * 0.8 });
  }

  return (
    <div className="activity-date-controls">
      <div className="activity-date-heading">
        <h2 id="activity-series-heading">Class dates</h2>
        {(edges.earlier || edges.later) && (
          <div className="activity-date-arrows">
            <button
              type="button"
              aria-label="Scroll to earlier dates"
              aria-disabled={!edges.earlier}
              onClick={() => scroll(-1)}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Scroll to later dates"
              aria-disabled={!edges.later}
              onClick={() => scroll(1)}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <div
        className="activity-date-strip"
        ref={strip}
        aria-label="Choose a class date"
        role="group"
      >
        {dates.map((date) => (
          <Link
            href={date.href}
            className="activity-date-link"
            ref={date.date === selected ? current : undefined}
            aria-current={date.date === selected ? "date" : undefined}
            prefetch={false}
            key={date.date}
          >
            {date.label}
          </Link>
        ))}
      </div>
    </div>
  );
}
