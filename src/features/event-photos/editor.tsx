"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  EVENT_GALLERY_SLOTS,
  eventPhotosUrl,
  type EventPhotos,
  type EventPhotosResult,
  type EventPhotoSlot,
  type EventPhotoTarget,
} from "@/domain/event-photos";
import "./event-photos.css";

async function loadPhotos(
  url: string,
  options: RequestInit,
): Promise<EventPhotosResult> {
  try {
    const response = await fetch(url, { ...options, cache: "no-store" });
    return (await response.json()) as EventPhotosResult;
  } catch {
    return { status: "unavailable" };
  }
}

export function requestEventPhotoSnapshot(target: EventPhotoTarget) {
  return loadPhotos(eventPhotosUrl(target), {});
}

export function requestEventPhoto(
  target: EventPhotoTarget,
  slot: EventPhotoSlot,
  revision: number,
  file?: File,
  signal?: AbortSignal,
) {
  return loadPhotos(eventPhotosUrl(target, { slot: String(slot) }), {
    method: file ? "POST" : "DELETE",
    headers: {
      "if-match": `"${revision}"`,
      ...(file ? { "content-type": file.type } : {}),
    },
    body: file,
    signal,
  });
}

export function useEventPhotoEditor(target: EventPhotoTarget | null) {
  const url = target ? eventPhotosUrl(target) : null;
  const [media, setMedia] = useState<EventPhotos | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(false);
  const [feedbackSlot, setFeedbackSlot] = useState<EventPhotoSlot>();
  const mutation = useRef<AbortController | null>(null);

  const receive = useCallback((result: EventPhotosResult, file?: File) => {
    if (result.status === "ready" || result.status === "saved") {
      setMedia(result.media);
      setReload(false);
      if (result.status === "saved")
        setMessage(file ? "Photo saved." : "Photo removed.");
      return;
    }
    const denied =
      result.status === "forbidden" || result.status === "signed-out";
    if (denied) setMedia(null);
    setReload(result.status !== "invalid" && !denied);
    setMessage(
      denied
        ? "Event photos are unavailable for this account."
        : result.status === "invalid"
          ? "Choose a single-frame JPEG, PNG or WebP up to 4 MiB."
          : result.status === "conflict"
            ? "The photos changed. Reload them before editing again."
            : "The photos could not be verified. Reload them before trying again.",
    );
  }, []);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void loadPhotos(url, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) receive(result);
    });
    return () => controller.abort();
  }, [url, receive]);

  const cancelMutation = useCallback(() => {
    mutation.current?.abort();
    mutation.current = null;
  }, []);
  useEffect(() => cancelMutation, [url, cancelMutation]);

  async function request(slot?: EventPhotoSlot, revision = 0, file?: File) {
    if (!url || !target || mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setFeedbackSlot(slot);
    setMessage("");
    const result = slot === undefined
      ? await loadPhotos(url, { signal: controller.signal })
      : await requestEventPhoto(target, slot, revision, file, controller.signal);
    if (controller.signal.aborted) return;
    mutation.current = null;
    setBusy(false);
    receive(result, file);
    return result;
  }

  return { media, message, busy, reload, request, saved: !!url, feedbackSlot };
}

export function EventPhotoControls({
  editor,
  cover = false,
}: {
  editor: ReturnType<typeof useEventPhotoEditor>;
  cover?: boolean;
}) {
  const { media, message, busy, reload, request, saved, feedbackSlot } = editor;
  const slots = cover ? [0 as const] : EVENT_GALLERY_SLOTS;
  const summary = cover
    ? "Help people recognise your event with a photo of the activity or venue."
    : "Show attendees what to expect with up to three photos.";
  return (
    <section
      className="event-photos-controls"
      aria-label={cover ? "Cover photo" : "Event photos"}
    >
      <h3>{cover ? "Cover photo" : "Event photos"}</h3>
      <p>{summary}</p>
      {!saved ? (
        !cover && <p>Save a draft to add your photos before publishing.</p>
      ) : (
        <>
          {media && (
            <div className="event-photo-slots">
              {slots.map((slot) => {
                const photo = media.photos.find((item) => item.slot === slot);
                if (!media.editable && !photo?.image) return null;
                const label = cover ? "cover photo" : `photo ${slot}`;
                return (
                  <div className="event-photo-slot" key={slot}>
                    {photo?.image && (
                      <Image
                        src={photo.image.url}
                        width={photo.image.width}
                        height={photo.image.height}
                        unoptimized
                        alt={
                          cover ? "Saved cover" : `Saved event photo ${slot}`
                        }
                      />
                    )}
                    {media.editable && (
                      <label className="event-photo-input">
                        <span>
                          {photo?.image ? "Replace" : "Add"} {label}
                        </span>
                        <input
                          aria-label={`${photo?.image ? "Replace" : "Add"} ${label}`}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          disabled={busy || reload}
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = "";
                            if (file)
                              void request(slot, photo?.revision ?? 0, file);
                          }}
                        />
                      </label>
                    )}
                    {media.editable && photo?.image && (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy || reload}
                        onClick={() => void request(slot, photo.revision)}
                      >
                        {cover ? "Use default cover" : `Remove photo ${slot}`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {media && !media.editable && (
            <p>Photos are read-only for this event.</p>
          )}
          {cover === (feedbackSlot === 0) && (
            <div aria-live="polite">
              {busy ? "Checking event photos…" : message}
              {reload && (
                <button
                  className="button secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => void request()}
                >
                  Reload event photos
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function CoachEventGalleryEditor({ eventId }: { eventId: string }) {
  const editor = useEventPhotoEditor({ eventId });
  return <EventPhotoControls editor={editor} />;
}
