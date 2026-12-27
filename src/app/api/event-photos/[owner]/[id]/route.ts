import { isEventId } from "@/domain/event-banners";
import {
  COACH_BANNER_MAX_SOURCE_BYTES,
  isWebsiteRevision,
} from "@/domain/coach-website";
import { isEventPhotoSlot, type EventPhotoTarget } from "@/domain/event-photos";
import { boundedRequestBody } from "@/server/http/bounded-body";
import {
  currentEventPhotos,
  eventPhotoBytes,
  saveEventPhoto,
} from "@/server/group-sessions/event-photo-service";
import { eventBannerResponse } from "@/app/api/coach/events/_http";
import {
  bannerBytesResponse,
  bannerExpectedRevision,
  sameWebsiteOrigin,
} from "@/app/api/coach/website/_http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ owner: string; id: string }> };
async function target({ params }: Context, query: URLSearchParams): Promise<EventPhotoTarget | null> {
  const { owner, id } = await params;
  if (!isEventId(id) || (owner !== "coach" && !isEventId(owner))) return null;
  const appointment = query.get("appointment");
  if (appointment !== null && appointment !== "owned" && appointment !== "linked") return null;
  if (appointment === "linked" && owner === "coach") return null;
  return { eventId: id, gymId: owner === "coach" ? undefined : owner, appointment: appointment ?? undefined };
}
function photoSlot(query: URLSearchParams) {
  const value = query.get("slot");
  return value !== null && /^[0-3]$/.test(value) ? Number(value) : -1;
}

export async function GET(request: Request, context: Context) {
  const query = new URL(request.url).searchParams;
  const event = await target(context, query);
  if (query.has("slot")) {
    const slot = photoSlot(query);
    const version = query.get("v") ?? "";
    if (!event || !isEventPhotoSlot(slot) || !/^[1-9]\d*$/.test(version))
      return bannerBytesResponse({ status: "not-found" });
    const view = query.get("view");
    return bannerBytesResponse(
      await eventPhotoBytes(
        event,
        slot,
        Number(version),
        view === "public" || view === "community" ? view : "owner",
      ),
    );
  }
  return eventBannerResponse(
    event ? await currentEventPhotos(event) : { status: "invalid" },
  );
}

async function change(request: Request, context: Context, remove: boolean) {
  const query = new URL(request.url).searchParams;
  const event = await target(context, query);
  const slot = photoSlot(query);
  const revision = bannerExpectedRevision(request);
  if (
    !event ||
    !isEventPhotoSlot(slot) ||
    !isWebsiteRevision(revision) ||
    !sameWebsiteOrigin(request)
  )
    return eventBannerResponse({ status: "invalid" });
  if (remove)
    return eventBannerResponse(
      await saveEventPhoto(event, slot, revision, null),
    );
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(
      request.headers.get("content-type")?.split(";", 1)[0] ?? "",
    )
  )
    return eventBannerResponse({ status: "invalid" });
  const bytes = await boundedRequestBody(
    request,
    COACH_BANNER_MAX_SOURCE_BYTES,
  );
  return eventBannerResponse(
    bytes
      ? await saveEventPhoto(event, slot, revision, bytes)
      : { status: "invalid" },
  );
}
export async function POST(request: Request, context: Context) {
  return change(request, context, false);
}
export async function DELETE(request: Request, context: Context) {
  return change(request, context, true);
}
