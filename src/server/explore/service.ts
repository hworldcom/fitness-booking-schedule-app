import "server-only";
import { profileInitials } from "@/auth/profile-presentation";
import { addCalendarDays, calendarDate } from "@/domain/coach-calendar";
import { coachProfileHref, coachRedirectHref } from "@/domain/coach-public-url";
import {
  normalizeCoachDirectoryFilters,
  type CoachDirectoryEntry,
} from "@/domain/coaches";
import type { EventPhotoTarget } from "@/domain/event-photos";
import { berlinWeekStart } from "@/domain/group-recurrence";
import { isCoachGroupClass, type GroupCursor } from "@/domain/group-sessions";
import { compareEventCursors } from "@/events/parsers";
import {
  gymCommunityPath,
  type PublicGymCommunity,
} from "@/domain/gym-community";
import { publicGymDirectory } from "@/server/communities/gym-service";
import {
  publicGymActivities,
  publicGymCommunityCover,
} from "@/server/communities/gym-workspace-service";
import { gymClassPath } from "@/domain/gym-workspace";
import { publicGymActivityRecords } from "@/server/db/communities/gym-repository";
import { publicCoachDirectory } from "@/server/coaches/service";
import { publicSessionCatalog } from "@/server/coaches/typed-session-service";
import { publicPrivateScheduleSummary } from "@/server/coaches/private-schedule-summary-service";
import { publicEventDirectory } from "@/server/group-sessions/directory-service";
import {
  visibleActivityCover,
  visibleCoachAppointmentCovers,
} from "@/server/group-sessions/event-photo-service";
import {
  eventExploreDates,
  explorePriceCap,
  matchesExploreItem,
  matchesExplorePrice,
  sortedExploreDates,
  type ExploreActivity,
  type ExploreCommunity,
  type ExploreFilters,
  type ExploreResults,
  type ExploreSection,
} from "@/explore/contracts";

const MAX_ACTIVITY_PAGES = 20;
const GYM_CLASS_PAGE_SIZE = 100;
const CONCURRENT_READS = 4;
type ActivityWithPhotoTarget = ExploreActivity & {
  photoTarget?: EventPhotoTarget;
};

async function readInBatches<T, R>(
  values: readonly T[],
  read: (value: T) => Promise<R>,
) {
  const results: R[] = [];
  for (let index = 0; index < values.length; index += CONCURRENT_READS) {
    results.push(
      ...(await Promise.all(
        values.slice(index, index + CONCURRENT_READS).map(read),
      )),
    );
  }
  return results;
}

async function gymActivities(filters: ExploreFilters) {
  const items: ActivityWithPhotoTarget[] = [];
  let after: { startsAt: string; id: string } | null = null;
  const kind = filters.formats.includes("group")
    ? filters.formats.includes("event")
      ? null
      : "class"
    : filters.formats.includes("event")
      ? "event"
      : null;
  try {
    for (let page = 0; page < MAX_ACTIVITY_PAGES; page++) {
      const batch = await publicGymActivityRecords({
        dates: filters.dates,
        categories: filters.categories,
        minimumCents: filters.min * 100,
        maximumCents:
          filters.max === explorePriceCap ? null : filters.max * 100,
        after,
        kind,
      });
      for (const {
        id: classId,
        name,
        instructor,
        kind: activityKind,
        description,
        startsAt,
        amountCents,
        gym,
      } of batch.slice(0, GYM_CLASS_PAGE_SIZE)) {
        const community = gymCard(gym);
        const id = `gym-class-${classId}`;
        const href = gymClassPath(gym.id, classId);
        const item: ActivityWithPhotoTarget = {
          ...community,
          id,
          kind: activityKind === "event" ? "event" : "group",
          title: name,
          description: description || instructor,
          href,
          photoTarget: { gymId: gym.id, eventId: classId },
          priceCents: amountCents,
          organizer: { name: gym.name, avatar: null, href: community.href },
          point: {
            ...community.point,
            id,
            name,
            ariaLabel: `${name} at ${gym.name}`,
          },
          dates: [{ date: calendarDate(startsAt), startsAt, href }],
        };
        if (matchesExploreItem(item, filters)) items.push(item);
      }
      const next = batch[GYM_CLASS_PAGE_SIZE];
      if (!next) return { items, unavailable: false };
      const cutoff = items[filters.limit - 1]?.dates[0]?.startsAt;
      // Finish the cutoff's time slot so the shared sort can order tied classes by name.
      if (
        items.length > filters.limit &&
        cutoff &&
        Date.parse(next.startsAt) > Date.parse(cutoff)
      )
        return { items, unavailable: false };
      const last = batch[GYM_CLASS_PAGE_SIZE - 1];
      after = { startsAt: last.startsAt, id: last.id };
    }
  } catch {
    return { items, unavailable: true };
  }
  return { items, unavailable: true };
}

function communityCard({
  coach,
  primaryLocation,
  website,
  areaLabel,
}: CoachDirectoryEntry): ExploreCommunity {
  const location = primaryLocation.location;
  return {
    id: `coach-${coach.slug}`,
    kind: "coach",
    title: coach.displayName,
    description: website?.introduction || coach.bio,
    href: coachProfileHref(coach),
    cover: website?.banner?.url ?? coach.portraitUrl,
    categories: coach.disciplines,
    place: areaLabel || location.label,
    point: {
      id: `coach-${coach.slug}`,
      name: coach.displayName,
      label: `${primaryLocation.publicName}, ${location.label}`,
      ariaLabel: `${coach.displayName} at ${primaryLocation.publicName}`,
      latitude: location.latitude,
      longitude: location.longitude,
      initials: profileInitials(coach.displayName),
      imageUrl: coach.portraitUrl,
    },
  };
}

function gymCard(gym: PublicGymCommunity): ExploreCommunity {
  const id = `gym-${gym.id}`;
  return {
    id,
    kind: "gym",
    title: gym.name,
    description: gym.description,
    href: gymCommunityPath(gym.id),
    cover: null,
    categories: gym.disciplines,
    place: gym.locationLabel,
    point: {
      id,
      name: gym.name,
      label: gym.locationLabel,
      ariaLabel: `${gym.name} at ${gym.locationLabel}`,
      latitude: gym.latitude,
      longitude: gym.longitude,
      initials: profileInitials(gym.name),
      imageUrl: null,
    },
  };
}

async function coachActivities(
  filters: ExploreFilters,
  week: string | undefined,
) {
  const items: ActivityWithPhotoTarget[] = [];
  let after: GroupCursor | null = null;
  for (let index = 0; index < MAX_ACTIVITY_PAGES; index++) {
    const result = await publicEventDirectory(
      {
        discipline:
          filters.categories.length === 1 ? filters.categories[0] : null,
        location: "",
        after,
        ...(week ? { week } : {}),
      },
      { includeCommunity: false },
    );
    if (result.status !== "ready") break;
    for (const session of result.page.items) {
      if (session.audience === "community") continue;
      if (!matchesExplorePrice(session.priceCents, filters)) continue;
      const dates = eventExploreDates(session, filters.dates);
      if (!dates.length) continue;
      const media = result.presentations[session.id];
      const id = `activity-${session.seriesId ?? session.id}`;
      const item: ActivityWithPhotoTarget = {
        id,
        kind: isCoachGroupClass(session) ? "group" : "event",
        dates,
        title: session.title,
        description: session.description,
        href: dates[0].href,
        ...(!media?.eventBanner && { photoTarget: { eventId: session.id } }),
        cover:
          media?.eventBanner?.url ??
          media?.coachBanner?.url ??
          media?.portraitUrl ??
          null,
        categories: [session.discipline],
        place: session.venue.name,
        priceCents: session.priceCents,
        ...(session.priceMode ? { priceMode: session.priceMode } : {}),
        organizer: {
          name: session.coach.name,
          avatar: media?.portraitUrl ?? null,
          href: media?.coachHref ?? coachProfileHref(session.coach),
        },
        point: {
          id,
          name: session.title,
          label: session.venue.label,
          ariaLabel: `${session.title} at ${session.venue.name}`,
          latitude: session.venue.latitude,
          longitude: session.venue.longitude,
          initials: profileInitials(session.coach.name),
          imageUrl: media?.portraitUrl ?? null,
        },
      };
      if (matchesExploreItem(item, filters)) items.push(item);
    }
    const next = result.page.nextCursor;
    if (!next) return { items, unavailable: false };
    if (after && compareEventCursors(next, after) <= 0) break;
    after = next;
  }
  return { items, unavailable: true };
}

async function privateActivity(
  entry: CoachDirectoryEntry,
  filters: ExploreFilters,
  today: string,
) {
  const community = communityCard(entry);
  const priceCents = entry.website?.startingRate?.amountCents ?? null;
  if (
    !matchesExplorePrice(priceCents, filters) ||
    !matchesExploreItem(community, { ...filters, query: "" })
  )
    return null;
  const catalog = await publicSessionCatalog(entry.coach.slug);
  if (!catalog) return null;
  const types = catalog.types.filter(
    (type) => type.format === "private" && type.bookable && !type.archived,
  );
  if (catalog.enabled && (!types.length || !catalog.locations.length))
    return null;
  const referenceTime = new Date().toISOString();
  const summary = await publicPrivateScheduleSummary(
    entry.coach.slug,
    catalog,
    entry.todaySlots,
    referenceTime,
  );
  if (!catalog.enabled && !entry.todaySlots.length) return null;
  if (summary.status !== "ready")
    throw new Error("Private schedule preview is unavailable.");
  const availableDates = summary.days.filter(
    ({ date, count }) =>
      count > 0 &&
      date >= today &&
      (!filters.dates.length || filters.dates.includes(date)),
  );
  if (filters.dates.length && !availableDates.length) return null;
  const location = entry.primaryLocation.publicName;
  const session = types.length === 1 ? types[0].id : undefined;
  const dates = availableDates.map(({ date }) => ({
    date,
    href: coachRedirectHref(community.href, { date, session }),
  }));
  const item: ActivityWithPhotoTarget = {
    ...community,
    id: `private-${entry.coach.slug}`,
    kind: "private",
    title:
      types.length === 1
        ? types[0].name
        : `Private training with ${community.title}`,
    description: types
      .map((type) => `${type.name} ${type.description}`)
      .join(" "),
    href:
      dates[0]?.href ??
      coachRedirectHref(community.href, { session, section: "private-schedule" }),
    ...(session && { photoTarget: { eventId: session, appointment: "owned" } }),
    point: {
      ...community.point,
      id: `private-${entry.coach.slug}`,
      ariaLabel: `Private training with ${community.title}, training base at ${location}`,
    },
    place: `${location} · Training base`,
    organizer: {
      name: community.title,
      href: community.href,
      avatar: entry.coach.portraitUrl,
    },
    priceCents,
    dates,
  };
  return matchesExploreItem(item, { ...filters, area: "" }) ? item : null;
}

async function directoryEntries() {
  return publicCoachDirectory(normalizeCoachDirectoryFilters({}));
}

export async function publicExplore(
  section: ExploreSection,
  filters: ExploreFilters,
  today: string,
): Promise<ExploreResults> {
  if (section === "communities") {
    const [directory, gyms] = await Promise.all([
      filters.host !== "gym" ? directoryEntries() : null,
      filters.host !== "coach"
        ? publicGymDirectory()
        : { gyms: [], unavailable: false },
    ]);
    const items = [
      ...(directory?.status === "ready"
        ? directory.entries.map(communityCard)
        : []),
      ...gyms.gyms.map(gymCard),
    ]
      .filter((item) => matchesExploreItem(item, filters))
      .sort(
        (left, right) =>
          left.title.localeCompare(right.title) ||
          left.id.localeCompare(right.id),
      );
    return {
      items: await readInBatches(items.slice(0, filters.limit), async (item) => {
        if (item.kind !== "gym") return item;
        const gymId = item.id.slice("gym-".length);
        const schedule = await publicGymActivities(gymId);
        if (schedule.status !== "ready") return item;
        const cover = await publicGymCommunityCover(gymId, schedule.activities);
        return cover ? { ...item, cover: cover.url } : item;
      }),
      hasMore: items.length > filters.limit,
      unavailable: directory?.status === "unavailable" || gyms.unavailable,
    };
  }

  const includePrivate =
    !filters.sessionTypeId &&
    (!filters.formats.length || filters.formats.includes("private"));
  const includeGymActivities =
    !filters.formats.length ||
    filters.formats.some((format) => format !== "private");
  const includeCoachActivities =
    !filters.sessionTypeId &&
    (!filters.formats.length ||
      filters.formats.includes("event") ||
      filters.formats.includes("group"));
  const weeks = filters.dates.length
    ? [
        ...new Set(
          filters.dates.map((date) =>
            berlinWeekStart(new Date(`${date}T12:00:00Z`)),
          ),
        ),
      ]
    : [undefined];
  const [groups, gymClasses, directory] = await Promise.all([
    includeCoachActivities
      ? readInBatches(weeks, (week) => coachActivities(filters, week))
      : [],
    !filters.sessionTypeId && includeGymActivities
      ? gymActivities(filters)
      : { items: [], unavailable: false },
    includePrivate ? directoryEntries() : null,
  ]);
  const privateItems =
    directory?.status === "ready"
      ? await readInBatches(directory.entries, async (entry) => {
          try {
            return {
              item: await privateActivity(entry, filters, today),
              unavailable: false,
            };
          } catch {
            return { item: null, unavailable: true };
          }
        })
      : [];
  const items = new Map<string, ActivityWithPhotoTarget>();
  for (const page of groups) {
    for (const item of page.items) {
      const previous = items.get(item.id);
      const dates = sortedExploreDates([
        ...(previous?.dates ?? []),
        ...item.dates,
      ]);
      items.set(item.id, { ...(previous ?? item), href: dates[0].href, dates });
    }
  }
  for (const { item } of privateItems) if (item) items.set(item.id, item);
  for (const item of gymClasses.items) items.set(item.id, item);
  const sorted = [...items.values()].sort((a, b) => {
    const aDate = a.dates[0]?.date ?? "9999";
    const bDate = b.dates[0]?.date ?? "9999";
    return (
      aDate.localeCompare(bDate) ||
      Date.parse(a.dates[0]?.startsAt ?? `${aDate}-01-01`) -
        Date.parse(b.dates[0]?.startsAt ?? `${bDate}-01-01`) ||
      a.title.localeCompare(b.title)
    );
  });
  const page = sorted.slice(0, filters.limit);
  const appointmentCovers = await visibleCoachAppointmentCovers(
    page.flatMap(({ photoTarget }) =>
      photoTarget?.appointment ? [photoTarget.eventId] : [],
    ),
  );
  return {
    items: await readInBatches(page, async ({ photoTarget, ...item }) => {
      const cover = photoTarget?.appointment
        ? appointmentCovers[photoTarget.eventId]
        : photoTarget && (await visibleActivityCover(photoTarget));
      return cover ? { ...item, cover: cover.url } : item;
    }),
    hasMore: sorted.length > filters.limit,
    unavailable:
      groups.some((page) => page.unavailable) ||
      gymClasses.unavailable ||
      directory?.status === "unavailable" ||
      privateItems.some((item) => item.unavailable),
    privateDatesLimited:
      includePrivate &&
      filters.dates.some((date) => date > addCalendarDays(today, 6)),
  };
}
