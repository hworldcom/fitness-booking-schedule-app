"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Dumbbell,
  MapPin,
  Star,
  UserRound,
  UsersRound,
} from "lucide-react";
import { Brand, Modal } from "@/components/ui";
import type { LocationMapPoint } from "@/location/contracts";
import styles from "./booking-page-preview.module.css";

const TrainingMap = dynamic(
  () =>
    import("@/location/components/location-results-map").then(
      (module) => module.LocationResultsMap,
    ),
  {
    ssr: false,
    loading: () => (
      <p className={styles.mapStatus} role="status">Loading map…</p>
    ),
  },
);

const sampleLocations: readonly LocationMapPoint[] = [
  {
    id: "sample-kreuzberg",
    name: "Kreuzberg",
    label: "Kreuzberg, Berlin",
    ariaLabel: "Sample training area: Kreuzberg, Berlin",
    latitude: 52.4987,
    longitude: 13.4189,
    initials: "NB",
    imageUrl: null,
    markerAppearance: {
      background: "#60427a",
      foreground: "#ffffff",
      accent: "#60427a",
    },
  },
];

type Format = "group" | "private";
type Session = {
  name: string;
  description: string;
  coach: string;
  minutes: number;
  price: number;
};
type Slot = { time: string; session: Session };

const fundamentals: Session = {
  name: "Boxing fundamentals",
  description: "Learn stance, footwork and simple combinations in a small group. Suitable for a first class.",
  coach: "Mara Klein",
  minutes: 60,
  price: 18,
};
const pads: Session = {
  name: "Pad work & conditioning",
  description: "Work through coached pad rounds, then finish with boxing-specific conditioning.",
  coach: "Leon Weber",
  minutes: 45,
  price: 16,
};
const technique: Session = {
  name: "Boxing technique",
  description: "Practice timing, movement and defensive drills with a partner.",
  coach: "Mara Klein",
  minutes: 60,
  price: 18,
};
const privateCoaching: Session = {
  name: "1:1 boxing coaching",
  description: "An individual session with drills and feedback tailored to your experience and goals.",
  coach: "Mara Klein",
  minutes: 60,
  price: 65,
};

const weekSchedules: Record<Format, Slot[][]> = {
  group: [
    [
      { time: "07:30", session: fundamentals },
      { time: "12:15", session: pads },
      { time: "18:30", session: technique },
    ],
    [
      { time: "17:15", session: fundamentals },
      { time: "19:00", session: pads },
    ],
    [{ time: "18:00", session: technique }],
    [{ time: "18:30", session: fundamentals }],
    [{ time: "12:15", session: pads }],
    [{ time: "10:00", session: fundamentals }],
    [],
  ],
  private: [
    [
      { time: "10:00", session: privateCoaching },
      { time: "13:15", session: privateCoaching },
      { time: "16:30", session: privateCoaching },
    ],
    [],
    [{ time: "11:00", session: privateCoaching }],
    [{ time: "15:30", session: privateCoaching }],
    [],
    [{ time: "12:00", session: privateCoaching }],
    [],
  ],
};

const daysPerWeek = 7;
const weekLabels = ["21–27 Dec", "28 Dec–3 Jan"];
const weekdays = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const headings = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const sampleDates = Array.from({ length: weekLabels.length * daysPerWeek }, (_, index) =>
  new Date(Date.UTC(2026, 11, 21 + index)),
);

export function BookingPagePreview() {
  const [format, setFormat] = useState<Format>("private");
  const [day, setDay] = useState(0);
  const [selection, setSelection] = useState<Slot | null>(null);
  const [selectedLocation, setSelectedLocation] = useState<string | null>(null);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const week = Math.floor(day / daysPerWeek);
  const weekStart = week * daysPerWeek;
  const times = weekSchedules[format];
  const slots = times[day % daysPerWeek];
  const dateLabel = headings.format(sampleDates[day]);
  const nextAvailableDay = sampleDates.findIndex(
    (_, index) => index > day && times[index % daysPerWeek].length,
  );
  const SlotIcon = format === "group" ? UsersRound : UserRound;

  return (
    <div className={styles.page}>
      <a className="skip-link" href="#booking-preview-content">Skip to content</a>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <Link href="/" className={styles.brand} aria-label="MovX Club home">
            <Brand />
          </Link>
          <span className={styles.previewLabel}>Design preview <span>· Sample data</span></span>
        </div>
      </header>

      <main id="booking-preview-content" className={styles.container} tabIndex={-1}>
        <header className={styles.hero}>
          <div className={styles.heroArt}>
            <Image
              src="/images/booking-page-preview-cover.webp"
              alt=""
              fill
              preload
              sizes="(max-width: 680px) 100vw, (max-width: 1152px) 66vw, 760px"
              className={styles.heroImage}
            />
          </div>
          <div className={styles.heroBody}>
            <span className={styles.studioMark} aria-hidden="true">NB</span>
            <h1>Northline Boxing</h1>
            <a className={styles.heroPlace} href="#location">
              <MapPin size={16} aria-hidden="true" /> Kreuzberg, Berlin
            </a>
            <p>One-to-one boxing coaching and small-group training. All levels welcome.</p>
            <a className={styles.heroAction} href="#calendar">
              View schedule <ArrowDown size={17} aria-hidden="true" />
            </a>
          </div>
        </header>

        <div className={styles.layout}>
          <section id="schedule" className={styles.schedule} aria-labelledby="schedule-heading">
            <div className={styles.scheduleTitle}>
              <h2 id="schedule-heading">Schedule</h2>
              <fieldset className={styles.formats}>
                <legend className="sr-only">Training format</legend>
                <label>
                  <input type="radio" name="training-format" checked={format === "private"} onChange={() => setFormat("private")} />
                  <UserRound size={17} aria-hidden="true" /> Private training
                </label>
                <label>
                  <input type="radio" name="training-format" checked={format === "group"} onChange={() => setFormat("group")} />
                  <UsersRound size={17} aria-hidden="true" /> Group sessions
                </label>
              </fieldset>
            </div>
            <div
              id="calendar"
              className={styles.calendar}
              role="region"
              aria-label="Training calendar"
              tabIndex={-1}
            >
              <div className={styles.calendarToolbar}>
                <div>
                  <CalendarDays size={18} aria-hidden="true" />
                  <strong>{weekLabels[week]}</strong>
                </div>
                <div>
                  <button type="button" className={styles.weekButton} aria-label="Previous week" disabled={week === 0} onClick={() => setDay(day - daysPerWeek)}>
                    <ChevronLeft size={19} aria-hidden="true" />
                  </button>
                  <button type="button" className={styles.weekButton} aria-label="Next week" disabled={week === weekLabels.length - 1} onClick={() => setDay(day + daysPerWeek)}>
                    <ChevronRight size={19} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className={styles.dayGrid} role="group" aria-label="Choose a day">
                {sampleDates.slice(weekStart, weekStart + daysPerWeek).map((date, index) => {
                  const dayIndex = weekStart + index;
                  const available = times[index].length;
                  return (
                    <button
                      type="button"
                      key={dayIndex}
                      className={styles.day}
                      aria-pressed={dayIndex === day}
                      aria-label={`${headings.format(date)}, ${available} ${available === 1 ? "session" : "sessions"}`}
                      onClick={() => setDay(dayIndex)}
                    >
                      <span>{weekdays.format(date)}</span>
                      <strong>{date.getUTCDate()}</strong>
                      <span className={styles.availabilityDot} data-available={available > 0} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={styles.resultsHeading}>
              <h3 aria-live="polite">{dateLabel}</h3>
              <span>Berlin time</span>
            </div>
            {slots.length ? (
              <ul className={styles.slots}>
                {slots.map((slot) => (
                  <li key={slot.time}>
                    <button type="button" className={styles.slot} onClick={() => setSelection(slot)}>
                      <span className={styles.slotTime}>{slot.time}</span>
                      <span className={styles.slotIcon}><SlotIcon size={20} aria-hidden="true" /></span>
                      <span className={styles.slotDetails}>
                        <strong>{slot.session.name}</strong>
                        <span>{slot.session.minutes} min · {slot.session.coach}</span>
                      </span>
                      <span className={styles.slotPrice}>€{slot.session.price}</span>
                      <ChevronRight className={styles.slotArrow} size={19} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className={styles.empty}>
                <p>No {format === "group" ? "group sessions" : "private times"} on this day.</p>
                {nextAvailableDay !== -1 && (
                  <button type="button" className={styles.textButton} onClick={() => setDay(nextAvailableDay)}>
                    Show next available day <ArrowRight size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </section>

          <aside className={styles.supporting} aria-label="Studio information">
            <section className={styles.location}>
              <span className={styles.supportingIcon}><MapPin size={22} aria-hidden="true" /></span>
              <h2>The studio</h2>
              <p><strong>Kreuzberg, Berlin</strong><br />Indoor boxing studio</p>
              <a href="#location" className={styles.textButton}>View map <ArrowRight size={16} aria-hidden="true" /></a>
            </section>
            <section className={styles.firstVisit}>
              <span className={styles.supportingIcon}><Dumbbell size={22} aria-hidden="true" /></span>
              <h2>First time here?</h2>
              <p>Start with Boxing fundamentals. Bring water and arrive 10 minutes early.</p>
              <a href="#about" className={styles.textButton}>About Northline <ArrowRight size={16} aria-hidden="true" /></a>
            </section>
          </aside>
        </div>

        <section
          id="location"
          className={styles.locationSection}
          aria-labelledby="location-heading"
          tabIndex={-1}
        >
          <h2 id="location-heading">Location</h2>
          <p><MapPin size={17} aria-hidden="true" /> Kreuzberg, Berlin · Sample training area</p>
          <div className={styles.locationMap} role="region" aria-label="Training location map">
            {mapUnavailable ? (
              <p className={styles.mapStatus} role="status">Map unavailable</p>
            ) : (
              <TrainingMap
                points={sampleLocations}
                selectedPointId={selectedLocation}
                onSelectPoint={(id) => setSelectedLocation((current) => current === id ? null : id)}
                onUnavailable={() => setMapUnavailable(true)}
                canvasAriaLabel="Kreuzberg, Berlin"
                coincidentItemLabel="Training location"
                markerVariant="pin"
              />
            )}
          </div>
        </section>

        <section id="about" className={styles.about}>
          <div>
            <h2>About Northline</h2>
            <p>Northline is a neighborhood boxing studio for people learning the basics, returning to training, or refining their technique. Classes stay small so there’s time for individual feedback.</p>
          </div>
          <div className={styles.review}>
            <h2>Reviews</h2>
            <blockquote>
              <span><Star size={15} aria-hidden="true" /> 5 out of 5</span>
              <p>“A welcoming first class. I left knowing exactly what to practise next.”</p>
              <cite>Alex R. · Sample review</cite>
            </blockquote>
          </div>
          <div>
            <h2>Good to know</h2>
            <details>
              <summary>Do I need boxing experience?</summary>
              <p>No. Boxing fundamentals starts with stance, footwork and basic combinations.</p>
            </details>
            <details>
              <summary>How does private training work?</summary>
              <p>Choose an available time and submit a request. The coach confirms the session.</p>
            </details>
          </div>
        </section>
      </main>

      {selection && (
        <Modal
          title={selection.session.name}
          eyebrow="Sample session"
          className={styles.sessionDialog}
          onClose={() => setSelection(null)}
        >
          <p>{selection.session.description}</p>
          <ul>
            <li><CalendarDays size={18} aria-hidden="true" /> {dateLabel}, {selection.time} Berlin time</li>
            <li><Clock3 size={18} aria-hidden="true" /> {selection.session.minutes} minutes · €{selection.session.price}</li>
            <li><UserRound size={18} aria-hidden="true" /> {selection.session.coach}</li>
            <li><MapPin size={18} aria-hidden="true" /> Northline Boxing · Kreuzberg, Berlin</li>
          </ul>
          <button type="button" className={styles.heroAction} onClick={() => setSelection(null)}>Back to schedule</button>
        </Modal>
      )}
    </div>
  );
}
