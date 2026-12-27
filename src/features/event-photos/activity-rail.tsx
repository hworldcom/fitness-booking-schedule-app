"use client";

import Image from "next/image";
import { ImagePlus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CoachBannerImage } from "@/domain/coach-website";
import { COACH_BANNER_MAX_SOURCE_BYTES } from "@/domain/coach-website";
import type { EventBannerResult, EventBanner } from "@/domain/event-banners";
import {
  EVENT_GALLERY_SLOTS,
  type EventPhotos,
  type EventPhotoSlot,
  type EventPhotoTarget,
} from "@/domain/event-photos";
import { requestEventBanner } from "@/features/coach-events/banner-client";
import { requestEventPhoto, useEventPhotoEditor } from "./editor";
import "./event-photos.css";

const ACCEPT = "image/jpeg,image/png,image/webp";
const FILE_TYPES = ACCEPT.split(",");
type Selection = { file: File; image: CoachBannerImage };

export function useActivityPhotoRail(
  target: EventPhotoTarget,
  saved: boolean,
  initialBanner?: EventBannerResult,
) {
  const savedPhotos = useEventPhotoEditor(saved ? target : null);
  const separateCover = !target.gymId && !target.appointment;
  const [banner, setBanner] = useState<EventBanner | null>(
    initialBanner?.status === "ready" || initialBanner?.status === "saved"
      ? initialBanner.eventBanner
      : null,
  );
  const [coverNeedsReload, setCoverNeedsReload] = useState(false);
  const [queued, setQueued] = useState(new Map<EventPhotoSlot, Selection>());
  const selected = useRef(new Map<EventPhotoSlot, Selection>());
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [attached, setAttached] = useState<EventPhotos | null>(null);

  useEffect(() => {
    const selections = selected.current;
    return () => {
      for (const { image } of selections.values())
        URL.revokeObjectURL(image.url);
      selections.clear();
    };
  }, []);

  function removeSelection(slot: EventPhotoSlot) {
    const current = selected.current.get(slot);
    if (!current) return;
    URL.revokeObjectURL(current.image.url);
    selected.current.delete(slot);
    setQueued(new Map(selected.current));
  }

  function stage(slot: EventPhotoSlot, file: File) {
    removeSelection(slot);
    selected.current.set(slot, {
      file,
      image: { url: URL.createObjectURL(file), width: 1200, height: 800 },
    });
    setQueued(new Map(selected.current));
  }

  async function send(slot: EventPhotoSlot, revision: number, file?: File) {
    if (slot === 0 && separateCover) {
      const result = await requestEventBanner(
        target.eventId,
        file
          ? { method: "POST", revision, file }
          : { method: "DELETE", revision },
      );
      if (result.status === "saved") setBanner(result.eventBanner);
      else if (saved && result.status !== "invalid") setCoverNeedsReload(true);
      return result.status;
    }
    const result = saved
      ? await savedPhotos.request(slot, revision, file)
      : await requestEventPhoto(target, slot, revision, file);
    if (!saved && result?.status === "saved") setAttached(result.media);
    return result?.status ?? "unavailable";
  }

  function failure(slot: EventPhotoSlot, status: string) {
    const name = slot === 0 ? "The cover" : `Photo ${slot}`;
    setMessage(
      status === "invalid"
        ? `${name} could not be used. Choose a different JPEG, PNG or WebP up to 4 MiB.`
        : saved
          ? `${name} could not be verified. Reload the current photos before trying again.`
          : `${name} could not be verified. Review the saved draft before publishing.`,
    );
  }

  const stored = (saved ? savedPhotos.media : attached)?.photos ?? [];
  const ready =
    !saved || (!!savedPhotos.media?.editable && !savedPhotos.reload);
  const canEditCover = separateCover
    ? !saved || (!!banner?.editable && !coverNeedsReload)
    : ready;
  const coverPhoto = stored.find(({ slot }) => slot === 0);
  const cover =
    queued.get(0)?.image ??
    (separateCover ? banner?.banner?.card : coverPhoto?.image) ??
    null;
  const pictures = EVENT_GALLERY_SLOTS.flatMap((slot) => {
    const image =
      queued.get(slot)?.image ??
      stored.find((photo) => photo.slot === slot)?.image;
    return image ? [{ slot, image }] : [];
  });

  async function choose(slot: EventPhotoSlot, file: File) {
    if (
      !FILE_TYPES.includes(file.type) ||
      !file.size ||
      file.size > COACH_BANNER_MAX_SOURCE_BYTES
    ) {
      failure(slot, "invalid");
      return false;
    }
    if (!saved) {
      stage(slot, file);
      return true;
    }
    const revision =
      slot === 0 && separateCover
        ? (banner?.revision ?? 0)
        : (stored.find((photo) => photo.slot === slot)?.revision ?? 0);
    const status = await send(slot, revision, file);
    if (status !== "saved") failure(slot, status);
    return status === "saved";
  }

  async function add(files: readonly File[], slot?: EventPhotoSlot) {
    if (working || (slot === 0 ? !canEditCover : !ready)) return;
    setMessage("");
    setWorking(true);
    try {
      const slots =
        slot === undefined
          ? EVENT_GALLERY_SLOTS.filter(
              (candidate) =>
                !pictures.some((photo) => photo.slot === candidate),
            )
          : [slot];
      for (
        let index = 0;
        index < Math.min(files.length, slots.length);
        index++
      ) {
        if (!(await choose(slots[index], files[index]))) return;
      }
      if (files.length > slots.length)
        setMessage("You can add up to three photos.");
    } finally {
      setWorking(false);
    }
  }

  async function remove(slot: EventPhotoSlot) {
    if (working) return;
    setMessage("");
    if (!saved) {
      removeSelection(slot);
      return;
    }
    const revision =
      slot === 0 && separateCover
        ? banner?.revision
        : stored.find((photo) => photo.slot === slot)?.revision;
    if (revision === undefined) return;
    setWorking(true);
    try {
      const status = await send(slot, revision);
      if (status !== "saved") failure(slot, status);
    } finally {
      setWorking(false);
    }
  }

  async function reloadCover() {
    setWorking(true);
    setMessage("");
    try {
      const result = await requestEventBanner(target.eventId, {
        method: "GET",
      });
      if (result.status === "ready") {
        setBanner(result.eventBanner);
        setCoverNeedsReload(false);
      } else {
        failure(0, result.status);
      }
    } finally {
      setWorking(false);
    }
  }

  async function attachQueued() {
    setWorking(true);
    setMessage("");
    try {
      for (const [slot, photo] of selected.current) {
        // Fresh drafts have empty photo slots. Retry the original revision so an
        // uncertain response cannot silently replace a concurrent attachment.
        const status = await send(slot, 0, photo.file);
        if (status !== "saved") {
          failure(slot, status);
          return false;
        }
        removeSelection(slot);
      }
      return true;
    } finally {
      setWorking(false);
    }
  }

  return {
    add,
    remove,
    attachQueued,
    cover,
    pictures,
    canEditCover,
    ready,
    working: working || savedPhotos.busy,
    saved,
    message: message || savedPhotos.message,
    reloadCover: coverNeedsReload ? reloadCover : undefined,
    reload: savedPhotos.reload ? () => void savedPhotos.request() : undefined,
    hasQueued: queued.size > 0,
  };
}

type Rail = ReturnType<typeof useActivityPhotoRail>;

export function ActivityCoverControl({
  rail,
  disabled,
}: {
  rail: Rail;
  disabled?: boolean;
}) {
  if (!rail.canEditCover) return null;
  return (
    <label className="activity-change-cover">
      <ImagePlus size={16} aria-hidden="true" />
      Change cover
      <input
        aria-label="Change cover"
        type="file"
        accept={ACCEPT}
        disabled={disabled || rail.working}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void rail.add([file], 0);
        }}
      />
    </label>
  );
}

export function ActivityGalleryControls({
  rail,
  disabled,
}: {
  rail: Rail;
  disabled?: boolean;
}) {
  return (
    <section className="activity-photo-rail" aria-label="Activity photos">
      <div className="activity-photo-rail-actions">
        {rail.ready && rail.pictures.length < 3 && (
          <label className="button secondary activity-add-photos">
            <Plus size={16} aria-hidden="true" />
            Add photos
            <input
              aria-label="Add photos"
              type="file"
              multiple
              accept={ACCEPT}
              disabled={disabled || rail.working}
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                if (files.length) void rail.add(files);
              }}
            />
          </label>
        )}
        <span>{rail.pictures.length} of 3</span>
      </div>
      {rail.ready && rail.pictures.length === 0 && (
        <p>Add up to three photos of your activity or venue.</p>
      )}
      {rail.pictures.length > 0 && (
        <ul
          className="activity-photo-thumbnails"
          aria-label="Additional photos"
        >
          {rail.pictures.map(({ slot, image }) => (
            <li key={slot}>
              <Image
                src={image.url}
                width={image.width}
                height={image.height}
                alt={`Photo ${slot}`}
                unoptimized
              />
              {rail.ready && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={disabled || rail.working}
                  onClick={() => void rail.remove(slot)}
                >
                  Remove photo {slot}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {rail.cover && rail.canEditCover && (
        <button
          type="button"
          className="button secondary"
          disabled={disabled || rail.working}
          onClick={() => void rail.remove(0)}
        >
          Use default cover
        </button>
      )}
      {rail.reloadCover && (
        <button
          type="button"
          className="button secondary"
          disabled={disabled || rail.working}
          onClick={() => void rail.reloadCover?.()}
        >
          Reload cover
        </button>
      )}
      {rail.reload && (
        <button
          type="button"
          className="button secondary"
          onClick={rail.reload}
        >
          Reload photos
        </button>
      )}
      <div role="status">{rail.working ? "Saving photos…" : rail.message}</div>
    </section>
  );
}

type PhotoDraftResult = { revision?: number; retry?: boolean };
type Submission<Payload> = {
  payload: Payload;
  revision?: number;
  retry?: boolean;
};

export function useActivityPhotoSave<Payload>(
  rail: Rail,
  saveDraft: (payload: Payload, retry: boolean) => Promise<PhotoDraftResult>,
  finish: (payload: Payload, revision: number) => Promise<void | boolean>,
) {
  const attempt = useRef<Submission<Payload> | null>(null);
  const running = useRef(false);
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  async function run(submission: Submission<Payload>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (submission.revision === undefined) {
        const result = await saveDraft(submission.payload, !!submission.retry);
        submission.revision = result.revision;
        if (result.revision === undefined) {
          submission.retry = result.retry;
          if (!result.retry) attempt.current = null;
          return;
        }
        setDraftSaved(true);
      }
      const revision = submission.revision;
      if (
        revision !== undefined &&
        active.current &&
        (await rail.attachQueued()) &&
        active.current
      ) {
        if ((await finish(submission.payload, revision)) !== false) {
          attempt.current = null;
          setDraftSaved(false);
        }
      }
    } catch {
      submission.retry = true;
      setMessage(
        submission.revision === undefined
          ? "The draft could not be verified. Retry the same save."
          : "The activity could not be verified. Review the saved draft before trying again.",
      );
    } finally {
      running.current = false;
      setRetrying(attempt.current !== null);
      setBusy(false);
    }
  }

  function submit(createPayload: () => Payload) {
    if (!rail.hasQueued && !attempt.current) return false;
    if (!running.current) {
      attempt.current ??= { payload: createPayload() };
      void run(attempt.current);
    }
    return true;
  }

  return { submit, busy, retrying, draftSaved, message };
}

export function useActivityPhotoSubmission(
  rail: Rail,
  saveDraft: (form: FormData, retry: boolean) => Promise<PhotoDraftResult>,
  finish: (form: FormData, revision: number) => Promise<void | boolean>,
) {
  const photos = useActivityPhotoSave(rail, saveDraft, finish);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (
      photos.submit(
        () =>
          new FormData(
            event.currentTarget,
            (event.nativeEvent as SubmitEvent).submitter,
          ),
      )
    )
      event.preventDefault();
  }
  return { ...photos, onSubmit };
}
