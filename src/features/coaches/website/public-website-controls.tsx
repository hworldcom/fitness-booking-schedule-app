"use client";
/* eslint-disable @next/next/no-img-element -- normalized public variants already have bounded dimensions; preserve runtime failure fallback */
import { useId, useRef, useState } from "react";
import { Ellipsis, Link2, Share2 } from "lucide-react";
import { Brand } from "@/components/ui";

export function PublicWebsiteBanner({
  url,
  name,
}: {
  url: string | null;
  name: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = url && failed !== url;
  return (
    <div
      className={`coach-website-banner${showImage ? " coach-website-banner-photo" : ""}`}
    >
      {showImage ? (
        <img
          src={url}
          alt={`${name} coaching banner`}
          width={1600}
          height={600}
          onError={() => setFailed(url)}
          ref={(image) => {
            if (image?.complete && image.naturalWidth === 0) setFailed(url);
          }}
        />
      ) : (
        <div className="coach-website-banner-fallback">
          {url && <small>Banner unavailable</small>}
        </div>
      )}
      <div className="coach-website-cover-brand" aria-hidden="true">
        <Brand />
      </div>
    </div>
  );
}

export function PublicWebsiteShare({
  url,
  path,
  title,
  description,
}: {
  url: string | null;
  path: string;
  title: string;
  description: string;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAddress, setShowAddress] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const addressId = useId();
  function recover(text: string) {
    setShowAddress(true);
    setMessage(text);
  }
  async function copy() {
    if (!url || busy) return;
    setBusy(true);
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Profile link copied.");
    } catch {
      recover(
        "Couldn’t copy the link. Select and copy the profile address below.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function share() {
    if (!url || busy) return;
    if (!navigator.share) {
      recover(
        "Sharing isn’t available in this browser. Copy the profile address below.",
      );
      return;
    }
    setBusy(true);
    try {
      await navigator.share({ title, text: description, url });
      setMessage("Profile shared.");
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        setMessage("Sharing cancelled.");
      } else {
        recover("Couldn’t share the profile. Copy the profile address below.");
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="coach-website-share"
      ref={details}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          event.currentTarget.open = false;
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && details.current?.open) {
          event.preventDefault();
          details.current.open = false;
          trigger.current?.focus();
        }
      }}
    >
      <summary ref={trigger} aria-label="More profile options">
        <Ellipsis size={21} aria-hidden="true" />
      </summary>
      <div className="coach-website-share-panel">
        <button
          type="button"
          onClick={() => void share()}
          disabled={!url || busy}
        >
          <Share2 size={16} aria-hidden="true" /> Share profile
        </button>
        <button
          type="button"
          onClick={() => void copy()}
          disabled={!url || busy}
        >
          <Link2 size={16} aria-hidden="true" /> Copy link
        </button>
        <p role="status">{message || (!url ? "Sharing is unavailable." : "")}</p>
        {(showAddress || !url) && (
          <>
            <label htmlFor={addressId}>Profile address</label>
            <input
              id={addressId}
              readOnly
              value={url ?? path}
              onFocus={(event) => event.currentTarget.select()}
            />
          </>
        )}
      </div>
    </details>
  );
}
