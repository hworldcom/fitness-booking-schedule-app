import { ImagePlus, Pencil, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { profileInitials } from "@/auth/profile-presentation";
import { Avatar } from "@/components/ui";
import type { BookingSiteImportDetails } from "@/domain/booking-site-import";
import { COACH_BANNER_MAX_SOURCE_BYTES } from "@/domain/coach-website";
import { normalizeProfileImageInBrowser } from "@/profile-images/browser-normalization";
import { BookingSiteCoverImage } from "./booking-site-draft";

export type BookingSitePhoto = "logo" | "cover";
const photoLabels = { logo: "Logo", cover: "Cover photo" };
const imageTypes = "image/jpeg,image/png,image/webp";

async function prepareCover(file: File) {
  if (
    !imageTypes.split(",").includes(file.type) ||
    !file.size ||
    file.size > COACH_BANNER_MAX_SOURCE_BYTES
  ) {
    throw new Error("Choose a JPEG, PNG or WebP cover photo up to 4 MiB.");
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(
      "This cover photo couldn’t be opened. Choose another image.",
    );
  });
  const { width, height } = bitmap;
  bitmap.close();
  if (
    width < 320 ||
    height < 120 ||
    width > 8192 ||
    height > 8192 ||
    width * height > 24_000_000
  ) {
    throw new Error(
      "Choose a cover photo at least 320 × 120 pixels and under 24 megapixels.",
    );
  }
  return file;
}

function readPreview(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(new Error("The photo couldn’t be read. Choose another image."));
    reader.onabort = reader.onerror;
    reader.readAsDataURL(file);
  });
}

export function BookingSiteImportPhotos({
  details,
  initialPhoto,
  onChange,
  onBusyChange,
}: {
  details: BookingSiteImportDetails;
  initialPhoto: BookingSitePhoto;
  onChange: (photo: BookingSitePhoto, url: string | undefined) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const actionsId = useId();
  const input = useRef<HTMLInputElement>(null);
  const currentRead = useRef(false);
  const [photo, setPhoto] = useState(initialPhoto);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selectedLabel = photoLabels[photo];
  const selectedUrl =
    photo === "logo" ? details.picturePreviewUrl : details.coverPreviewUrl;

  async function choose(file: File) {
    if (currentRead.current) return;
    currentRead.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const prepared = await (photo === "logo"
        ? normalizeProfileImageInBrowser(file)
        : prepareCover(file));
      onChange(photo, await readPreview(prepared));
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Choose another photo.",
      );
    } finally {
      currentRead.current = false;
      setBusy(false);
      onBusyChange(false);
      if (input.current) input.current.value = "";
    }
  }

  function editButton(target: BookingSitePhoto) {
    return (
      <button
        className={`booking-site-photo-edit booking-site-photo-edit-${target}`}
        type="button"
        aria-label={target === "logo" ? "Edit logo photo" : "Edit cover photo"}
        aria-controls={actionsId}
        aria-pressed={photo === target}
        disabled={busy}
        onClick={() => {
          setPhoto(target);
          setError("");
        }}
      >
        <Pencil size={17} aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className="booking-site-field-editor booking-site-photo-editor">
      <div className="booking-site-photo-stage">
        <div className="booking-site-photo-stage-cover">
          {details.coverPreviewUrl ? (
            <BookingSiteCoverImage url={details.coverPreviewUrl} />
          ) : (
            <span>No cover photo</span>
          )}
          {editButton("cover")}
        </div>
        <div className="booking-site-photo-stage-logo">
          <Avatar
            initials={profileInitials(details.displayName ?? "") || "–"}
            imageUrl={details.picturePreviewUrl}
            alt={details.picturePreviewUrl ? "Logo" : "No logo"}
          />
          {editButton("logo")}
        </div>
      </div>
      <div
        id={actionsId}
        className="booking-site-photo-actions"
        role="group"
        aria-label={`${selectedLabel} actions`}
      >
        <strong>{selectedLabel}</strong>
        <p>
          {photo === "logo"
            ? "Square crop · JPEG, PNG or WebP up to 8 MB"
            : "Wide crop · JPEG, PNG or WebP up to 4 MiB"}
        </p>
        <div>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <ImagePlus size={16} aria-hidden="true" /> Choose new photo
          </button>
          <input
            ref={input}
            type="file"
            accept={imageTypes}
            aria-label={`Choose ${selectedLabel.toLowerCase()} file`}
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void choose(file);
            }}
          />
          {selectedUrl && (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                setError("");
                onChange(photo, undefined);
              }}
            >
              <Trash2 size={16} aria-hidden="true" /> Remove
            </button>
          )}
        </div>
        {photo === "logo" && details.pictureUrl && (
          <a href={details.pictureUrl} target="_blank" rel="noopener noreferrer">
            Open source picture
          </a>
        )}
        {busy && <p role="status">Preparing photo…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}
