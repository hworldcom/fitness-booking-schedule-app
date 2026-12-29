"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Map as MapIcon,
  MapPin,
  Search,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type MouseEvent,
} from "react";
import { Avatar } from "@/components/ui";
import { profileInitials } from "@/auth/profile-presentation";
import { addCalendarDays } from "@/domain/coach-calendar";
import { COACH_DIRECTORY_QUERY_LIMIT } from "@/domain/coaches";
import { CREATE_COMMUNITY_PATH } from "@/domain/gym-community";
import {
  DEFAULT_GYM_COVER,
  DEFAULT_GYM_COVER_LABEL,
} from "@/features/communities/gym-cover";
import { donationPrice } from "@/features/events/event-contract";
import {
  DEFAULT_APPOINTMENT_COVER,
  DEFAULT_CLASS_COVER,
  DEFAULT_COVER_SLOGAN,
  DEFAULT_EVENT_COVER,
} from "@/features/session-types/activity-cover";
import { BERLIN_SEARCH_ORIGIN, distanceInKm } from "@/explore/location";
import type { LocationDevicePosition } from "@/location/contracts";
import { ExploreDatePicker, ExploreDialog, ExploreFilterForm } from "./dialogs";
import { ExploreLocationPicker, useExploreLocation } from "./location-picker";
import {
  exploreDateLimit,
  exploreHosts,
  exploreHref,
  exploreListPageSize,
  exploreParams,
  explorePaths,
  explorePriceCap,
  type ExploreDate,
  type ExploreFilters,
  type ExploreHost,
  type ExploreItem,
  type ExploreResults,
  type ExploreSection,
} from "@/explore/contracts";

const ResultsMap = dynamic(
  () =>
    import("@/location/components/location-results-map").then(
      (module) => module.LocationResultsMap,
    ),
  { ssr: false },
);
const sectionLabels = {
  activities: "Classes & events",
  communities: "Communities",
};
const itemLabels = {
  private: "Private class",
  group: "Group class",
  event: "Event",
  coach: "Coach",
  gym: "Gym",
};
const defaultCovers = {
  private: DEFAULT_APPOINTMENT_COVER,
  group: DEFAULT_CLASS_COVER,
  event: DEFAULT_EVENT_COVER,
  gym: DEFAULT_GYM_COVER,
  coach: null,
};
const currency = new Intl.NumberFormat("en", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});
const dayLabel = new Intl.DateTimeFormat("en", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "Europe/Berlin",
});
const timeLabel = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Europe/Berlin",
});
const subscribe = () => () => {};
const sessionKey = (section: ExploreSection) => `movx-explore:${section}`;

function dateLabel(date: ExploreDate) {
  return `${dayLabel.format(new Date(`${date.date}T12:00:00Z`))}${date.startsAt ? ` · ${timeLabel.format(new Date(date.startsAt))}` : ""}`;
}

function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  );
}

function ExploreImage({
  src,
  fallback = null,
  fallbackLabel = DEFAULT_COVER_SLOGAN,
  className,
  gym = false,
}: {
  src: string | null;
  fallback?: string | null;
  fallbackLabel?: string;
  className: string;
  gym?: boolean;
}) {
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const image = [src, fallback].find(
    (url) => url && !failedSources.includes(url),
  );
  function reject(url: string) {
    setFailedSources((known) =>
      known.includes(url) ? known : [...known, url],
    );
  }
  return (
    <span className={className} aria-hidden="true">
      {image ? (
        // URLs are already validated public-media projections, including same-origin routes.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={image}
          src={image}
          alt=""
          loading="lazy"
          onError={() => reject(image)}
          ref={(node) => {
            if (node?.complete && !node.naturalWidth) reject(image);
          }}
        />
      ) : gym ? (
        <Building2 size={26} strokeWidth={1.4} />
      ) : (
        <UserRound size={24} strokeWidth={1.4} />
      )}
      {image && image === fallback && (
        <span className="activity-cover-slogan">{fallbackLabel}</span>
      )}
    </span>
  );
}

function Card({
  item,
  onChooseDates,
  compact = false,
}: {
  item: ExploreItem;
  onChooseDates: (item: ExploreItem, trigger: HTMLButtonElement) => void;
  compact?: boolean;
}) {
  const activity = "organizer" in item ? item : null;
  const firstDate = activity?.dates[0];
  const multipleDates = Boolean(activity && activity.dates.length > 1);
  const selectDate = activity?.kind === "private" && multipleDates;
  const hostName = activity?.organizer.name ?? item.title;
  const hostAvatar = (
    <Avatar
      small
      initials={activity ? profileInitials(hostName) : item.point.initials}
      imageUrl={activity ? activity.organizer.avatar : item.point.imageUrl}
      color={
        item.kind === "gym" || activity?.organizer.href.startsWith("/gyms/")
          ? "lavender"
          : "lime"
      }
    />
  );
  const price = activity?.priceCents;
  const priceText =
    price == null
      ? null
      : activity?.priceMode === "donation"
        ? donationPrice(price)
        : `${activity?.kind === "private" ? "From " : ""}${price === 0 ? "Free" : currency.format(price / 100)}`;
  return (
    <article
      className={`explore-card ${compact ? "explore-card-compact" : ""}`}
    >
      <div className="explore-card-media">
        <ExploreImage
          key={item.cover}
          src={item.cover}
          fallback={defaultCovers[item.kind]?.url ?? null}
          fallbackLabel={
            item.kind === "gym" ? DEFAULT_GYM_COVER_LABEL : undefined
          }
          className="explore-cover"
          gym={item.kind === "gym"}
        />
        <span className="explore-card-kind">{itemLabels[item.kind]}</span>
        {activity ? (
          <Link
            href={activity.organizer.href}
            className="explore-card-avatar explore-card-host-link"
            aria-label={`View ${hostName} profile`}
            prefetch={false}
          >
            {hostAvatar}
          </Link>
        ) : (
          <span className="explore-card-avatar">{hostAvatar}</span>
        )}
      </div>
      <div className="explore-card-body">
        <h3>
          <Link
            className="explore-card-title"
            href={item.href}
            prefetch={false}
          >
            {item.title}
          </Link>
        </h3>
        {activity ? (
          <>
            <Link
              href={activity.organizer.href}
              prefetch={false}
              className="explore-organizer"
            >
              <span>{activity.organizer.name}</span>
            </Link>
            <p className="explore-card-place" title={item.place}>
              {item.place}
            </p>
            <p className="explore-card-meta">
              {selectDate && firstDate ? (
                <button
                  type="button"
                  className="explore-card-dates"
                  aria-haspopup="dialog"
                  aria-label={`Choose a date for ${item.title}`}
                  onClick={(event) => onChooseDates(item, event.currentTarget)}
                >
                  {dateLabel(firstDate)} +{activity.dates.length - 1}
                </button>
              ) : (
                <span>
                  {firstDate
                    ? `${dateLabel(firstDate)}${multipleDates ? ` +${activity.dates.length - 1}` : ""}`
                    : "Check schedule"}
                </span>
              )}
              {priceText && <strong>{priceText}</strong>}
            </p>
          </>
        ) : (
          <>
            <p className="explore-card-place" title={item.place}>
              {[item.categories[0], item.place].filter(Boolean).join(" · ")}
            </p>
            {item.description && (
              <p className="explore-card-description">{item.description}</p>
            )}
          </>
        )}
      </div>
    </article>
  );
}

export function PublicExplore({
  section,
  filters,
  today,
  results,
}: {
  section: ExploreSection;
  filters: ExploreFilters;
  today: string;
  results: ExploreResults;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const interactive = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const [dialog, setDialog] = useState<"dates" | "filters" | "area" | null>(
    null,
  );
  const [itemDates, setItemDates] = useState<ExploreItem | null>(null);
  const [mapError, setMapError] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const locationPickerId = useId();
  const rail = useRef<HTMLDivElement>(null);
  const { position, setPosition } = useExploreLocation();
  const customArea =
    filters.area && filters.area.toLowerCase() !== "berlin"
      ? filters.area
      : null;
  const devicePosition = customArea ? null : position;
  const pin = search?.get("pin");
  const mapped = search
    ? search.get("layout") === "map"
    : filters.layout === "map";
  const activeFilters: ExploreFilters = {
    ...filters,
    layout: mapped ? "map" : "cards",
  };
  const currentHref = exploreHref(section, activeFilters);
  const cardsHref = exploreHref(section, { ...activeFilters, layout: "cards" });
  const mapHref = exploreHref(section, { ...activeFilters, layout: "map" });
  const showMap = mapped && interactive && !mapError;
  const items = useMemo(() => {
    if (!devicePosition) return results.items;
    return results.items
      .map((item) => ({
        item,
        distance: distanceInKm(devicePosition, item.point),
      }))
      .sort((a, b) => a.distance - b.distance)
      .map(({ item }) => item);
  }, [devicePosition, results.items]);
  const points = useMemo(() => items.map(({ point }) => point), [items]);
  const camera = useMemo(() => {
    if (devicePosition) return { ...devicePosition, zoom: 12, revision: 0 };
    if (!points.length)
      return { ...BERLIN_SEARCH_ORIGIN, zoom: 10.5, revision: 0 };
    return null;
  }, [devicePosition, points.length]);
  const selected = items.find(({ id }) => id === pin) ?? items[0];
  const activeDates = filters.dates.length;
  const filterCount =
    filters.categories.length +
    filters.formats.length +
    Number(filters.min !== 0 || filters.max !== explorePriceCap);
  const dateShortcuts = [0, 1, 2].map((offset) =>
    addCalendarDays(today, offset),
  );
  const otherSection = section === "activities" ? "communities" : "activities";
  const heading =
    section === "communities"
      ? "Communities"
      : activeDates
        ? "Selected dates"
        : "Upcoming";
  const emptyTitle = results.unavailable
    ? "Results unavailable"
    : section === "communities"
      ? "No matching communities"
      : "No matching activities";
  const defaultFilters = {
    ...activeFilters,
    query: "",
    area: "",
    dates: [],
    categories: [],
    formats: [],
    sessionTypeId: null,
    host: "all" as const,
    min: 0,
    max: explorePriceCap,
    limit: exploreListPageSize,
  };

  useEffect(() => {
    try {
      window.sessionStorage.setItem(sessionKey(section), currentHref);
    } catch {
      /* Tab storage can be disabled. */
    }
  }, [currentHref, section]);

  useEffect(() => {
    if (dialog || itemDates) return;
    const previous = trigger.current;
    trigger.current = null;
    previous?.focus();
  }, [dialog, itemDates]);

  function closeDialog() {
    setDialog(null);
    setItemDates(null);
  }

  function dismissLocation(restoreFocus: boolean) {
    if (!restoreFocus) trigger.current = null;
    closeDialog();
  }

  function openDialog(name: "dates" | "filters" | "area", button: HTMLElement) {
    trigger.current = button;
    setDialog(name);
  }

  function openItemDates(item: ExploreItem, button: HTMLButtonElement) {
    trigger.current = button;
    setItemDates(item);
  }

  function apply(update: Partial<ExploreFilters>) {
    closeDialog();
    router.push(
      exploreHref(section, {
        ...activeFilters,
        limit: exploreListPageSize,
        ...update,
      }),
      { scroll: false },
    );
  }

  function chooseLocation(next: LocationDevicePosition | null) {
    setPosition(next);
    if (next && customArea) apply({ area: "" });
    else if (!next && customArea) apply({ area: "Berlin" });
    else closeDialog();
  }

  function searchFromCurrentLocation(event: FormEvent<HTMLFormElement>) {
    if (!devicePosition) return;
    event.preventDefault();
    const query = new FormData(event.currentTarget).get("query");
    if (typeof query === "string") apply({ query });
  }

  function showOtherSection(event: MouseEvent<HTMLAnchorElement>) {
    if (!plainClick(event)) return;
    try {
      const saved = window.sessionStorage.getItem(sessionKey(otherSection));
      if (!saved) return;
      const url = new URL(saved, window.location.origin);
      if (
        url.origin !== window.location.origin ||
        url.pathname !== explorePaths[otherSection]
      )
        return;
      event.preventDefault();
      if (devicePosition) url.searchParams.delete("area");
      router.push(`${url.pathname}${url.search}`);
    } catch {
      /* The ordinary link is still available. */
    }
  }

  function toggleMap(event: MouseEvent<HTMLAnchorElement>) {
    if (!plainClick(event)) return;
    event.preventDefault();
    setMapError(false);
    const parameters = exploreParams({
      ...activeFilters,
      layout: mapped ? "cards" : "map",
    });
    if (pin) parameters.set("pin", pin);
    window.history.pushState(
      null,
      "",
      `${explorePaths[section]}${parameters.size ? `?${parameters}` : ""}`,
    );
    window.scrollTo(0, 0);
  }

  function selectPin(id: string) {
    const params = exploreParams(activeFilters);
    params.set("pin", id);
    window.history.replaceState(null, "", `${explorePaths[section]}?${params}`);
    const container = rail.current;
    const target = container?.querySelector<HTMLElement>(
      `[data-rail-id="${CSS.escape(id)}"]`,
    );
    if (container && target) {
      const top =
        target.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop;
      container.scrollTo({ top, behavior: "instant" });
    }
  }

  const locationOpen = dialog === "area";
  const locationControl = (
    <>
      <button
        className="explore-location-button"
        type="button"
        aria-expanded={locationOpen}
        aria-controls={locationOpen ? locationPickerId : undefined}
        onClick={(event) =>
          locationOpen ? closeDialog() : openDialog("area", event.currentTarget)
        }
      >
        <MapPin size={17} aria-hidden="true" />
        <span>{devicePosition ? "Near me" : customArea || "Berlin"}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {locationOpen && (
        <ExploreLocationPicker
          id={locationPickerId}
          trigger={trigger}
          selection={devicePosition ? "device" : customArea ? null : "berlin"}
          onChoose={chooseLocation}
          onDismiss={dismissLocation}
        />
      )}
    </>
  );
  const more = results.hasMore && (
    <Link
      className="explore-chip explore-more"
      href={exploreHref(section, {
        ...activeFilters,
        limit: filters.limit + exploreListPageSize,
      })}
      scroll={false}
      prefetch={false}
    >
      Show more
    </Link>
  );

  return (
    <div
      className={`public-explore ${showMap ? "public-explore-map-mode" : ""}`}
    >
      <h1 className="sr-only">Explore {sectionLabels[section]}</h1>
      {!mapped && (
        <div className="explore-top">
          <div className="explore-search-wrap">
            <div className="explore-search-pill">
              <form
                action={explorePaths[section]}
                method="get"
                aria-label="Search Explore"
                key={currentHref}
                onSubmit={searchFromCurrentLocation}
              >
                {[...exploreParams(activeFilters)]
                  .filter(([name]) => name !== "query" && name !== "limit")
                  .map(([name, value]) => (
                    <input
                      key={`${name}:${value}`}
                      type="hidden"
                      name={name}
                      value={value}
                    />
                  ))}
                <input
                  type="search"
                  name="query"
                  aria-label={
                    section === "activities"
                      ? "Search classes and events"
                      : "Search communities"
                  }
                  placeholder={
                    section === "activities"
                      ? "Search classes and events"
                      : "Search coaches and gyms"
                  }
                  defaultValue={filters.query}
                  maxLength={COACH_DIRECTORY_QUERY_LIMIT}
                />
                <button
                  className="explore-icon-button explore-search-submit"
                  type="submit"
                  aria-label="Search"
                >
                  <Search size={19} aria-hidden="true" />
                </button>
              </form>
              {locationControl}
            </div>
            <a
              className="explore-icon-button explore-map-toggle"
              href={mapHref}
              aria-label="Show map"
              onClick={toggleMap}
            >
              <MapIcon size={20} aria-hidden="true" />
            </a>
          </div>
          <nav className="explore-tabs" aria-label="Explore views">
            {(Object.keys(explorePaths) as ExploreSection[]).map(
              (destination) => (
                <Link
                  key={destination}
                  href={
                    destination === section
                      ? currentHref
                      : explorePaths[destination]
                  }
                  aria-current={destination === section ? "page" : undefined}
                  onClick={
                    destination === section ? undefined : showOtherSection
                  }
                  prefetch={false}
                >
                  {sectionLabels[destination]}
                </Link>
              ),
            )}
          </nav>
        </div>
      )}
      <div className={`explore-toolbar ${mapped ? "explore-toolbar-map" : ""}`}>
        {mapped && (
          <div className="explore-map-actions">
            <a
              className="explore-icon-button explore-map-toggle"
              href={cardsHref}
              aria-label="Back to cards"
              onClick={toggleMap}
            >
              <ArrowLeft size={20} aria-hidden="true" />
            </a>
            {locationControl}
          </div>
        )}
        <div
          className="explore-toolbar-group"
          role="group"
          aria-label={
            section === "activities" ? "Activity filters" : "Community filters"
          }
        >
          {section === "activities" ? (
            <>
              <Link
                className="explore-chip"
                aria-current={!activeDates ? "true" : undefined}
                href={exploreHref(section, {
                  ...activeFilters,
                  dates: [],
                  limit: exploreListPageSize,
                })}
                scroll={false}
                prefetch={false}
              >
                Upcoming
              </Link>
              {dateShortcuts.map((date, index) => {
                const active = filters.dates.includes(date);
                const dates = active
                  ? filters.dates.filter((item) => item !== date)
                  : [...filters.dates, date].sort();
                return (
                  <Link
                    key={date}
                    className="explore-chip explore-date-shortcut"
                    aria-current={active ? "true" : undefined}
                    aria-disabled={
                      !active && activeDates >= exploreDateLimit
                        ? true
                        : undefined
                    }
                    href={exploreHref(section, {
                      ...activeFilters,
                      dates:
                        !active && activeDates >= exploreDateLimit
                          ? filters.dates
                          : dates,
                      limit: exploreListPageSize,
                    })}
                    scroll={false}
                    prefetch={false}
                  >
                    {index === 0 ? "Today" : dateLabel({ date, href: "" })}
                  </Link>
                );
              })}
              <button
                type="button"
                className="explore-chip"
                aria-haspopup="dialog"
                onClick={(event) => openDialog("dates", event.currentTarget)}
              >
                <CalendarDays size={16} aria-hidden="true" />
                Choose dates
                {activeDates > 0 && (
                  <span className="explore-chip-count">{activeDates}</span>
                )}
              </button>
            </>
          ) : (
            (Object.keys(exploreHosts) as ExploreHost[]).map((host) => (
              <Link
                key={host}
                className="explore-chip"
                aria-current={filters.host === host ? "true" : undefined}
                href={exploreHref(section, {
                  ...activeFilters,
                  host,
                  limit: exploreListPageSize,
                })}
                scroll={false}
                prefetch={false}
              >
                {exploreHosts[host]}
              </Link>
            ))
          )}
          <span className="explore-filter-divider" aria-hidden="true" />
          {filters.sessionTypeId && (
            <Link
              className="explore-chip"
              href={exploreHref(section, {
                ...activeFilters,
                sessionTypeId: null,
                formats: ["group", "event"],
                limit: exploreListPageSize,
              })}
              prefetch={false}
            >
              Show all class types
            </Link>
          )}
          <button
            className="explore-chip explore-filters-button"
            type="button"
            disabled={!interactive}
            aria-haspopup="dialog"
            onClick={(event) => openDialog("filters", event.currentTarget)}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            Filters
            {filterCount > 0 && (
              <span className="explore-chip-count">{filterCount}</span>
            )}
          </button>
        </div>
      </div>
      {(results.unavailable ||
        results.privateDatesLimited ||
        (mapped && mapError)) && (
        <div className="explore-notices" role="status">
          {results.unavailable && (
            <p>
              Some results are temporarily unavailable.{" "}
              <a href={currentHref}>Try again</a>
            </p>
          )}
          {results.privateDatesLimited && (
            <p>
              Explore shows private training dates up to seven days ahead. Open
              a coach’s schedule for later dates.
            </p>
          )}
          {mapped && mapError && (
            <p>
              Map unavailable. Cards are still available.{" "}
              <button
                className="explore-text-button"
                type="button"
                onClick={() => setMapError(false)}
              >
                Retry map
              </button>
            </p>
          )}
        </div>
      )}
      {showMap ? (
        <section
          className="explore-map"
          aria-label={
            section === "activities" ? "Activity map" : "Community map"
          }
        >
          <div className="explore-map-canvas">
            <ResultsMap
              points={points}
              selectedPointId={selected?.id ?? null}
              onSelectPoint={selectPin}
              onUnavailable={() => setMapError(true)}
              canvasAriaLabel={
                section === "activities"
                  ? "Published training venues"
                  : "Published community locations"
              }
              coincidentItemLabel={
                section === "activities" ? "Activity" : "Community"
              }
              markerVariant="pin"
              recenterOnSelection={false}
              cooperativeGestures={false}
              devicePosition={devicePosition}
              camera={camera}
              autoFit={!devicePosition}
            />
          </div>
          <aside className="explore-map-rail" aria-label="Map results">
            <h2>
              {heading} <span>{results.items.length}</span>
            </h2>
            <div className="explore-map-list" ref={rail}>
              {!results.items.length && (
                <p className="explore-empty">{emptyTitle}</p>
              )}
              {items.map((item) => (
                <div
                  key={item.id}
                  data-rail-id={item.id}
                  className="explore-map-result"
                  data-selected={item.id === selected?.id}
                >
                  <Card item={item} compact onChooseDates={openItemDates} />
                  <button
                    className="explore-icon-button explore-select-pin"
                    type="button"
                    aria-label={`Select map pin for ${item.title}`}
                    aria-pressed={item.id === selected?.id}
                    onClick={() => selectPin(item.id)}
                  >
                    <MapPin size={16} />
                  </button>
                </div>
              ))}
              {more}
            </div>
          </aside>
          <div className="explore-map-mobile-result" aria-live="polite">
            {!selected && <p className="explore-empty">{emptyTitle}</p>}
            {selected && (
              <Card
                key={selected.id}
                item={selected}
                compact
                onChooseDates={openItemDates}
              />
            )}
            {more}
          </div>
        </section>
      ) : (
        <section
          className="explore-results"
          aria-labelledby="explore-results-title"
        >
          <header className="explore-results-heading">
            <h2 id="explore-results-title">{heading}</h2>
            <span role="status">
              {results.items.length}{" "}
              {results.items.length === 1 ? "result" : "results"}
            </span>
          </header>
          {results.items.length ? (
            <div className="explore-grid">
              {items.map((item) => (
                <Card key={item.id} item={item} onChooseDates={openItemDates} />
              ))}
            </div>
          ) : (
            <div className="explore-empty">
              <h3>{emptyTitle}</h3>
              {!results.unavailable && (
                <Link
                  href={exploreHref(section, defaultFilters)}
                  prefetch={false}
                >
                  Clear filters
                </Link>
              )}
            </div>
          )}
          {more}
          {section === "communities" && (
            <Link
              className="explore-create-community"
              href={CREATE_COMMUNITY_PATH}
              prefetch={false}
            >
              Create a community
            </Link>
          )}
        </section>
      )}
      {dialog === "dates" && (
        <ExploreDialog title="Choose dates" onClose={closeDialog}>
          <ExploreDatePicker
            today={today}
            dates={filters.dates}
            onApply={(dates) => apply({ dates })}
          />
        </ExploreDialog>
      )}
      {dialog === "filters" && (
        <ExploreDialog title="Filters" onClose={closeDialog}>
          <ExploreFilterForm
            section={section}
            filters={filters}
            onApply={apply}
          />
        </ExploreDialog>
      )}
      {itemDates && "dates" in itemDates && (
        <ExploreDialog title={itemDates.title} onClose={closeDialog}>
          <div className="explore-dialog-body">
            <p>{itemDates.description}</p>
            <ul className="explore-occurrences" aria-label="Available dates">
              {itemDates.dates.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} prefetch={false} onClick={closeDialog}>
                    {dateLabel(item)}{" "}
                    <ChevronRight size={17} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </ExploreDialog>
      )}
    </div>
  );
}
