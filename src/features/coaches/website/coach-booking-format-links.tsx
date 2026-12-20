"use client";

import { useSyncExternalStore } from "react";
import { UserRound, UsersRound } from "lucide-react";

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("popstate", onChange);
  };
}

export function CoachBookingFormatLinks() {
  const groupSelected = useSyncExternalStore(
    subscribe,
    () => location.hash === "#groups",
    () => null,
  );
  return (
    <nav className="coach-booking-formats" aria-label="Training format">
      <a
        href="#private-schedule"
        aria-current={groupSelected === false ? "true" : undefined}
      >
        <UserRound size={17} aria-hidden="true" /> Private training
      </a>
      <a href="#groups" aria-current={groupSelected ? "true" : undefined}>
        <UsersRound size={17} aria-hidden="true" /> Group sessions
      </a>
    </nav>
  );
}
