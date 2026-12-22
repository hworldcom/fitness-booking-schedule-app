"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { addCalendarDays } from "@/domain/coach-calendar";
import { COACH_DISCIPLINES, type CoachDiscipline } from "@/domain/coaches";
import {
  exploreCalendarDays,
  exploreDateLimit,
  exploreFormats,
  explorePriceCap,
  type ExploreFilters,
  type ExploreFormat,
  type ExploreSection,
} from "@/explore/contracts";

const utcDate = (date: string) => new Date(`${date}T12:00:00Z`);
const monthLabel = new Intl.DateTimeFormat("en", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const fullDay = new Intl.DateTimeFormat("en", {
  dateStyle: "full",
  timeZone: "UTC",
});
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function ExploreDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function close() {
    ref.current?.close();
    onClose();
  }

  return (
    <dialog
      ref={ref}
      className="public-explore-dialog"
      aria-labelledby="explore-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="explore-dialog-inner">
        <header>
          <h2 id="explore-dialog-title">{title}</h2>
          <button
            type="button"
            className="explore-icon-button"
            aria-label="Close"
            onClick={close}
          >
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function ExploreDatePicker({
  today,
  dates,
  onApply,
}: {
  today: string;
  dates: readonly string[];
  onApply: (dates: string[]) => void;
}) {
  const [selected, setSelected] = useState([...dates]);
  const [month, setMonth] = useState((dates[0] ?? today).slice(0, 7));
  const last = addCalendarDays(today, exploreCalendarDays - 1);
  const firstDay = utcDate(`${month}-01`);
  const monthShift = (offset: number) =>
    new Date(
      Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth() + offset, 1),
    )
      .toISOString()
      .slice(0, 7);
  const next = monthShift(1);
  const previous = monthShift(-1);
  const leading = (firstDay.getUTCDay() + 6) % 7;
  const numberOfDays = Math.round(
    (Date.parse(`${next}-01`) - Date.parse(`${month}-01`)) / 86_400_000,
  );

  function toggleDate(date: string) {
    setSelected((current) =>
      current.includes(date)
        ? current.filter((value) => value !== date)
        : current.length < exploreDateLimit
          ? [...current, date].sort()
          : current,
    );
  }

  return (
    <>
      <div className="explore-dialog-body">
        <div className="explore-calendar-heading">
          <button
            className="explore-icon-button"
            type="button"
            aria-label="Previous month"
            disabled={previous < today.slice(0, 7)}
            onClick={() => setMonth(previous)}
          >
            <ChevronLeft size={19} />
          </button>
          <h3 aria-live="polite">{monthLabel.format(firstDay)}</h3>
          <button
            className="explore-icon-button"
            type="button"
            aria-label="Next month"
            disabled={next > last.slice(0, 7)}
            onClick={() => setMonth(next)}
          >
            <ChevronRight size={19} />
          </button>
        </div>
        <div className="explore-calendar-grid">
          {weekdays.map((day) => (
            <span key={day} aria-hidden="true">
              {day}
            </span>
          ))}
          {Array.from({ length: leading }, (_, index) => (
            <span key={`gap-${index}`} aria-hidden="true" />
          ))}
          {Array.from({ length: numberOfDays }, (_, index) => {
            const date = addCalendarDays(`${month}-01`, index);
            const active = selected.includes(date);
            return (
              <button
                key={date}
                type="button"
                aria-label={fullDay.format(utcDate(date))}
                aria-pressed={active}
                disabled={
                  date < today ||
                  date > last ||
                  (!active && selected.length === exploreDateLimit)
                }
                onClick={() => toggleDate(date)}
              >
                {index + 1}
              </button>
            );
          })}
        </div>
        <p className="explore-dialog-note" role="status">
          {selected.length
            ? `${selected.length} of ${exploreDateLimit} dates selected`
            : "Select multiple dates across the calendar."}
        </p>
      </div>
      <footer>
        <button
          type="button"
          className="explore-text-button"
          onClick={() => setSelected([])}
        >
          Clear
        </button>
        <button
          type="button"
          className="explore-primary-button"
          onClick={() => onApply(selected)}
        >
          Apply dates
        </button>
      </footer>
    </>
  );
}

function PriceRange({
  min,
  max,
  onChange,
}: {
  min: number;
  max: number;
  onChange: (min: number, max: number) => void;
}) {
  const lowLabel = min === 0 ? "Free" : `€${min}`;
  const highLabel =
    max === explorePriceCap ? `€${max}+` : max === 0 ? "Free" : `€${max}`;
  return (
    <fieldset className="explore-price">
      <legend>Price range</legend>
      <output>
        {lowLabel} – {highLabel}
      </output>
      <div className="explore-price-slider">
        <div className="explore-price-track" aria-hidden="true">
          <div style={{ left: `${min}%`, right: `${100 - max}%` }} />
        </div>
        <input
          aria-label="Minimum price"
          aria-valuetext={lowLabel}
          type="range"
          min={0}
          max={explorePriceCap}
          value={min}
          style={{ zIndex: min === explorePriceCap ? 3 : 1 }}
          onChange={(event) =>
            onChange(Math.min(Number(event.target.value), max), max)
          }
        />
        <input
          aria-label="Maximum price"
          aria-valuetext={highLabel}
          type="range"
          min={0}
          max={explorePriceCap}
          value={max}
          style={{ zIndex: 2 }}
          onChange={(event) =>
            onChange(min, Math.max(min, Number(event.target.value)))
          }
        />
      </div>
      <div className="explore-price-labels" aria-hidden="true">
        <span>Free</span>
        <span>€100+</span>
      </div>
    </fieldset>
  );
}

export function ExploreFilterForm({
  section,
  filters,
  onApply,
}: {
  section: ExploreSection;
  filters: ExploreFilters;
  onApply: (
    options: Pick<ExploreFilters, "formats" | "categories" | "min" | "max">,
  ) => void;
}) {
  const [formats, setFormats] = useState<readonly ExploreFormat[]>(
    filters.formats,
  );
  const [categories, setCategories] = useState<readonly CoachDiscipline[]>(
    filters.categories,
  );
  const [price, setPrice] = useState({ min: filters.min, max: filters.max });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onApply({ formats, categories, ...price });
      }}
    >
      <div className="explore-dialog-body explore-filter-fields">
        {section === "activities" && (
          <>
            <fieldset>
              <legend>Activity type</legend>
              <div className="explore-options">
                {(Object.keys(exploreFormats) as ExploreFormat[]).map(
                  (format) => (
                    <label key={format}>
                      <input
                        type="checkbox"
                        checked={formats.includes(format)}
                        onChange={(event) =>
                          setFormats(
                            event.target.checked
                              ? [...formats, format]
                              : formats.filter((item) => item !== format),
                          )
                        }
                      />
                      {exploreFormats[format]}
                    </label>
                  ),
                )}
              </div>
            </fieldset>
            <PriceRange
              {...price}
              onChange={(min, max) => setPrice({ min, max })}
            />
          </>
        )}
        <fieldset>
          <legend>Categories</legend>
          <div className="explore-options">
            {COACH_DISCIPLINES.map((category) => (
              <label key={category}>
                <input
                  type="checkbox"
                  checked={categories.includes(category)}
                  onChange={(event) =>
                    setCategories(
                      event.target.checked
                        ? [...categories, category]
                        : categories.filter((item) => item !== category),
                    )
                  }
                />
                {category}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <footer>
        <button
          type="button"
          className="explore-text-button"
          onClick={() => {
            setFormats([]);
            setCategories([]);
            setPrice({ min: 0, max: explorePriceCap });
          }}
        >
          Clear filters
        </button>
        <button type="submit" className="explore-primary-button">
          Apply filters
        </button>
      </footer>
    </form>
  );
}
