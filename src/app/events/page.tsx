import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, X } from "lucide-react";
import { COACH_DISCIPLINES } from "@/domain/coaches";
import { berlinWeekStart } from "@/domain/group-recurrence";
import { eventPageHref } from "@/events/queries";
import type { EventSearch } from "@/events/contracts";
import { EventsUnavailable } from "@/features/events/event-ui";
import { DirectorySearchRow } from "@/components/directory-search-row";
import { publicEventDirectory } from "@/server/group-sessions/directory-service";
import { eventDirectoryHref } from "@/features/events/directory-contract";
import { parseEventDirectory } from "@/events/parsers";
import { EventResults } from "@/features/events/event-results";
import "@/features/events/events.css";
import "@/features/events/event-directory.css";

export const metadata: Metadata = {
  title: "Group training in Berlin",
  description:
    "Discover coach-led group training in Berlin. Reserve a seat in a Free or pay-at-session activity.",
};
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<EventSearch>;
}) {
  const directory = parseEventDirectory(await searchParams);
  const filters = directory?.filters;
  const result = filters ? await publicEventDirectory(filters) : null;
  const thisWeek = berlinWeekStart();
  const nextWeek = berlinWeekStart(new Date(), 1);
  const activeFilters = Boolean(
    filters?.discipline ||
    filters?.location ||
    filters?.sessionTypeId ||
    filters?.week ||
    filters?.after,
  );
  return (
    <div className="events-page events-discovery-page public-directory">
      <header className="directory-heading">
        <h1>Events</h1>
      </header>
      <div className="directory-search-toolbar">
        <form
          key={filters ? eventPageHref(filters, null) : "invalid-filters"}
          action="/events"
          method="get"
          aria-label="Filter group sessions"
        >
          {directory?.explicitView && (
            <input type="hidden" name="view" value={directory.view} />
          )}
          {filters?.sessionTypeId && (
            <input
              type="hidden"
              name="sessionType"
              value={filters.sessionTypeId}
            />
          )}
          <DirectorySearchRow
            id="event-location"
            name="location"
            label="Training place"
            placeholder="Venue or neighbourhood"
            defaultValue={filters?.location ?? ""}
            maxLength={160}
            submitLabel="Find sessions"
          />
          <div className="directory-filter-row">
            <label className="directory-select-filter">
              <span className="sr-only">Week</span>
              <select name="week" defaultValue={filters?.week ?? ""}>
                <option value="">All upcoming dates</option>
                <option value={thisWeek}>This week</option>
                <option value={nextWeek}>Next week</option>
                {filters?.week &&
                  filters.week !== thisWeek &&
                  filters.week !== nextWeek && (
                    <option value={filters.week}>Week of {filters.week}</option>
                  )}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </label>
            <label className="directory-select-filter">
              <span className="sr-only">Discipline</span>
              <select
                name="discipline"
                defaultValue={filters?.discipline ?? ""}
              >
                <option value="">All disciplines</option>
                {COACH_DISCIPLINES.map((discipline) => (
                  <option key={discipline} value={discipline}>
                    {discipline}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </label>
            {activeFilters && (
              <Link className="directory-clear-search" href="/events">
                <X size={15} aria-hidden="true" />
                <span>Clear filters</span>
              </Link>
            )}
          </div>
        </form>
        {filters?.sessionTypeId && (
          <p className="events-session-type-notice">
            Showing this coach’s session type.{" "}
            <Link href="/events">Show all group sessions</Link>
          </p>
        )}
      </div>
      <div className="events-discovery-content">
        {!filters ? (
          <section className="events-state" role="alert">
            <h2>These filters or page details are invalid</h2>
            <p>
              Choose a discipline and a training place, or return to the first
              page.
            </p>
            <Link href="/events">Reset search</Link>
          </section>
        ) : !directory || result?.status !== "ready" ? (
          <EventsUnavailable
            href={eventDirectoryHref(
              filters,
              filters.after,
              directory?.explicitView ? directory.view : undefined,
            )}
          />
        ) : (
          <EventResults
            key={eventPageHref(filters, filters.after)}
            initial={result}
            directory={directory}
          />
        )}
        <p className="events-footnote">
          A reservation and coach confirmation are separate. Status is shown
          here in MovX; email or push notifications are not provided. For paid
          sessions, the coach collects at the venue. MovX does not collect or
          verify payment.
        </p>
      </div>
    </div>
  );
}
