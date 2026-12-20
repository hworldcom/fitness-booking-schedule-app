"use client";

import { useEffect, useId, useRef, useState } from "react";
import { publicCoachHandle } from "@/domain/coach-public-url";
import { isCoachPublicSlug } from "@/domain/coaches";

const coachRoute = "/coaches/";
const previewActions = ["click", "auxclick", "keydown", "submit"];

function isPublicBookingPagePath(path: string) {
  return path.startsWith(coachRoute)
    ? isCoachPublicSlug(path.slice(coachRoute.length))
    : path.startsWith("/") && publicCoachHandle(path.slice(1)) !== null;
}

function blockPreviewAction(event: Event) {
  if (
    event.type === "keydown" &&
    !["Enter", " "].includes((event as KeyboardEvent).key)
  )
    return;

  const control = (event.target as Element | null)?.closest?.(
    "a, button, input, select, textarea, [role='button'], [role='link']",
  );
  if (event.type !== "submit" && !control) return;

  event.preventDefault();
  event.stopImmediatePropagation();
  const fragment = control?.getAttribute("href");
  if (event.type === "click" && fragment?.startsWith("#")) {
    control?.ownerDocument.getElementById(fragment.slice(1))?.scrollIntoView();
  }
}

export function PublishedBookingSitePreview({
  path,
  siteHost,
}: {
  path: string;
  siteHost: string;
}) {
  const heading = useId();
  const explanation = useId();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [loadedPath, setLoadedPath] = useState<string | null>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let activeDocument: Document | null = null;

    function attachPreviewGuard() {
      const document = frame?.contentDocument;
      if (
        !document ||
        document === activeDocument ||
        document.URL === "about:blank"
      )
        return;
      for (const action of previewActions) {
        activeDocument?.removeEventListener(action, blockPreviewAction, true);
        document.addEventListener(action, blockPreviewAction, true);
      }
      activeDocument = document;
      window.clearInterval(check);
      setLoadedPath(path);
    }

    // The frame can finish loading before React hydrates the host window.
    const check = window.setInterval(attachPreviewGuard, 100);
    const stopChecking = window.setTimeout(
      () => window.clearInterval(check),
      30_000,
    );
    frame.addEventListener("load", attachPreviewGuard);
    return () => {
      frame.removeEventListener("load", attachPreviewGuard);
      window.clearInterval(check);
      window.clearTimeout(stopChecking);
      for (const action of previewActions)
        activeDocument?.removeEventListener(action, blockPreviewAction, true);
    };
  }, [path]);

  return (
    <aside className="booking-site-page-preview" aria-labelledby={heading}>
      <h3 id={heading}>Booking page preview</h3>
      {isPublicBookingPagePath(path) ? (
        <>
          <p id={explanation}>
            This is how your published page looks now. Scroll to see the full
            page, or open it to use its controls.
          </p>
          {loadedPath !== path && (
            <p role="status">Loading the published page…</p>
          )}
          <div className="booking-site-live-window">
            <div className="booking-site-live-address">
              {siteHost}
              {path}
            </div>
            {/* Use the public route itself so this stage reflects the published page, including sections below the fold. */}
            <iframe
              key={path}
              ref={frameRef}
              title="Published booking page"
              aria-describedby={explanation}
              tabIndex={loadedPath === path ? 0 : -1}
              src={path}
              sandbox="allow-same-origin allow-scripts"
              referrerPolicy="same-origin"
            />
          </div>
        </>
      ) : (
        <p>Preview unavailable. Use View booking site to open the page.</p>
      )}
    </aside>
  );
}
