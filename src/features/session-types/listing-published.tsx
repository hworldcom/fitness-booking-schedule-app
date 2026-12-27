"use client";

import { Eye, Link2 } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import { Modal } from "@/components/ui";
import type { CoachBannerImage } from "@/domain/coach-website";
import { WebsiteLinkIcon } from "@/features/coaches/website/website-link-icon";
import {
  DEFAULT_APPOINTMENT_COVER,
  DEFAULT_EVENT_COVER,
  DEFAULT_COVER_SLOGAN,
} from "./activity-cover";
import "./activity-cover.css";
import "./listing-published.css";

const defaultActivityCover: CoachBannerImage = {
  url: "/images/default-listing-cover.webp",
  width: 768,
  height: 1150,
};

export type PublishedListing = Readonly<{
  kind: "class" | "event" | "appointment";
  name: string;
  timing: string;
  price: string;
  href: string;
  audience?: "community";
  cover?: CoachBannerImage;
}>;

export function ListingPublishedDialog({
  listing,
  onClose,
}: {
  listing: PublishedListing;
  onClose: () => void;
}) {
  const [feedback, setFeedback] = useState("");
  const [manualLink, setManualLink] = useState("");
  const [instagram, setInstagram] = useState(false);
  const [failedCoverUrl, setFailedCoverUrl] = useState<string>();
  const fallbackCover =
    listing.kind === "appointment" ? DEFAULT_APPOINTMENT_COVER
      : listing.kind === "event" ? DEFAULT_EVENT_COVER
      : defaultActivityCover;
  const cover =
    listing.cover && listing.cover.url !== failedCoverUrl
      ? listing.cover
      : fallbackCover;
  const listingUrl = () => new URL(listing.href, window.location.origin).href;

  async function copyLink() {
    const url = listingUrl();
    try {
      await navigator.clipboard.writeText(url);
      setManualLink("");
      setFeedback("Link copied.");
    } catch {
      setManualLink(url);
      setFeedback("Select and copy the listing link below.");
    }
  }

  function share(network: "linkedin" | "facebook") {
    const url = listingUrl();
    const destination =
      network === "linkedin"
        ? `https://www.linkedin.com/sharing/share-offsite/?${new URLSearchParams({ url })}`
        : `https://www.facebook.com/sharer/sharer.php?${new URLSearchParams({ u: url })}`;
    window.open(destination, "_blank", "noopener,noreferrer");
  }

  return (
    <Modal
      title={`Your ${listing.kind} is live!`}
      eyebrow=""
      onClose={onClose}
      className="listing-published"
    >
      <div className="listing-published-summary">
        <div className="listing-published-cover">
          <Image
            key={cover.url}
            src={cover.url}
            className={
              cover === fallbackCover
                ? "listing-published-default-cover"
                : undefined
            }
            width={cover.width}
            height={cover.height}
            alt=""
            loading="eager"
            unoptimized
            onError={
              cover === fallbackCover
                ? undefined
                : () => setFailedCoverUrl(cover.url)
            }
          />
          {cover === fallbackCover && (
            <span className="activity-cover-slogan">
              {DEFAULT_COVER_SLOGAN}
            </span>
          )}
        </div>
        <h3>{listing.name}</h3>
        <p className="listing-published-timing">{listing.timing}</p>
        <p className="listing-published-details">
          {listing.price} ·{" "}
          {listing.audience === "community" ? "Community members" : "Everyone"}
        </p>
      </div>
      <div
        className="listing-published-actions"
        role={listing.audience ? undefined : "group"}
        aria-label={listing.audience ? undefined : "Share listing"}
      >
        {!listing.audience && (
          <>
            <button
              type="button"
              className="listing-published-social"
              aria-label="LinkedIn"
              title="Share on LinkedIn"
              onClick={() => share("linkedin")}
            >
              <WebsiteLinkIcon platform="linkedin" />
            </button>
            <button
              type="button"
              className="listing-published-social"
              aria-label="Facebook"
              title="Share on Facebook"
              onClick={() => share("facebook")}
            >
              <WebsiteLinkIcon platform="facebook" />
            </button>
            <button
              type="button"
              className="listing-published-social"
              aria-label="Instagram"
              title="Share on Instagram"
              aria-expanded={instagram}
              onClick={() => {
                setInstagram(!instagram);
                if (!instagram) void copyLink();
              }}
            >
              <WebsiteLinkIcon platform="instagram" />
            </button>
            <button
              type="button"
              aria-label="Copy link"
              title="Copy link"
              onClick={() => void copyLink()}
            >
              <Link2 size={13} aria-hidden="true" />
              <span className="listing-published-action-label">Copy link</span>
            </button>
          </>
        )}
        <a
          className="listing-published-primary"
          href={listing.href}
          aria-label="View listing"
          title="View listing"
        >
          <Eye size={13} aria-hidden="true" />
          <span className="listing-published-action-label">View listing</span>
        </a>
      </div>
      {instagram && (
        <p className="listing-published-help">
          Paste the listing link into a Link sticker when you create an
          Instagram Story.{" "}
          <a href="https://www.instagram.com/" target="_blank" rel="noreferrer">
            Open Instagram
          </a>
        </p>
      )}
      {feedback && (
        <p className="listing-published-help" role="status">
          {feedback}
        </p>
      )}
      {manualLink && (
        <input
          className="listing-published-address"
          aria-label="Listing link"
          value={manualLink}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </Modal>
  );
}

export function ListingPublishedFlash({
  listing,
  returnFocusId,
}: {
  listing: PublishedListing;
  returnFocusId: string;
}) {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    const current = new URL(window.location.href);
    current.searchParams.delete("published");
    window.history.replaceState(null, "", current);
  }, []);
  return dismissed ? null : (
    <ListingPublishedDialog
      listing={listing}
      onClose={() => {
        setDismissed(true);
        requestAnimationFrame(() =>
          document.getElementById(returnFocusId)?.focus(),
        );
      }}
    />
  );
}
