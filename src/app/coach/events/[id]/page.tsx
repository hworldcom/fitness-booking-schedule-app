import Link from "next/link";
import { redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import type { EventSearch } from "@/events/contracts";
import {
  coachEventHref,
  ownerEventId,
  ownerPageCursor,
} from "@/events/owner-form";
import { ownerIssueMessage } from "@/features/coach-events/contract";
import { CoachEventsAccess } from "@/features/coach-events/access";
import {
  CoachEventDetail,
  CoachEventsFrame,
  CoachEventsState,
} from "@/features/coach-events/screens";
import { ownedGroupEvent } from "@/server/group-sessions/owner-service";
import { currentEventBanner } from "@/server/group-sessions/banner-service";
import { EventBannerEditor } from "@/features/coach-events/banner-editor";
import { CoachEventGalleryEditor } from "@/features/event-photos/editor";
import {
  ListingPublishedFlash,
  type PublishedListing,
} from "@/features/session-types/listing-published";
import {
  eventDate,
  eventHref,
  eventPrice,
  eventTime,
} from "@/features/events/event-contract";
import { isCoachGroupClass } from "@/domain/group-sessions";
import { publicGroupSessions } from "@/server/group-sessions/service";

export const metadata = { title: "Manage group session" };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<EventSearch>;
}) {
  const id = ownerEventId((await params).id),
    search = await searchParams;
  const after = ownerPageCursor(search, true);
  if (!id || after === false)
    return (
      <CoachEventsFrame>
        <CoachEventsState status="invalid" />
      </CoachEventsFrame>
    );
  const href = coachEventHref(id);
  const state = await ownedGroupEvent(id, after);
  if (state.status === "signed-out" || state.status === "preview")
    redirect(signInHref(href));
  if (state.status !== "ready")
    return (
      <CoachEventsFrame>
        <CoachEventsState status={state.status} href={href} />
      </CoachEventsFrame>
    );
  const message = ownerIssueMessage(search.issue);
  const { session } = state.value;
  const isClass = isCoachGroupClass(session);
  const showPublication =
    search.published === "1" &&
    session.publishedAt &&
    (session.displayStatus === "open" || session.displayStatus === "confirmed");
  const [banner, publicListing] = await Promise.all([
    currentEventBanner(id),
    showPublication && session.audience !== "community"
      ? publicGroupSessions({ action: "detail", args: { slug: session.slug } })
      : null,
  ]);
  const listing: PublishedListing | null =
    showPublication &&
    (session.audience === "community" ||
      (publicListing?.status === "ready" &&
        "session" in publicListing.value &&
        publicListing.value.session?.id === id))
      ? {
          kind: isClass ? "class" : "event",
          name: session.title,
          timing: `${eventDate(session.startsAt)}–${eventTime(session.endsAt)} Berlin time`,
          price: eventPrice(session.priceCents, session.priceMode),
          href: eventHref(session),
          audience: session.audience === "community" ? "community" : undefined,
          cover:
            banner.status === "ready" || banner.status === "saved"
              ? banner.eventBanner.banner?.card
              : undefined,
        }
      : null;
  const bannerKey =
    banner.status === "ready" || banner.status === "saved"
      ? `${id}:${banner.eventBanner.revision}:${banner.eventBanner.editable}`
      : `${id}:${banner.status}`;
  return (
    <CoachEventsFrame>
      <CoachEventsAccess
        identity={state.context.identity}
        scope={state.context.scope}
      >
        <Link href="/coach/events">← All coach events</Link>
        {listing && (
          <ListingPublishedFlash
            key={listing.href}
            listing={listing}
            returnFocusId="coach-event-title"
          />
        )}
        {message && (
          <section className="coach-event-notice" role="alert">
            <p>{message}</p>
            <a href={href}>Reload saved session</a>
          </section>
        )}
        <CoachEventDetail
          session={session}
          roster={state.value.roster}
          context={state.context}
          after={!!after}
          bannerEditor={
            <EventBannerEditor key={bannerKey} eventId={id} initial={banner} event={!isClass} />
          }
          photoEditor={<CoachEventGalleryEditor eventId={id} />}
        />
      </CoachEventsAccess>
    </CoachEventsFrame>
  );
}
