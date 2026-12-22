"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Check, LocateFixed, MapPin } from "lucide-react";
import { useActor } from "@/auth/client/actor-provider";
import { useAuthSession } from "@/auth/client/session-provider";
import { exploreVisitScope } from "@/features/coaches/explore-discovery-model";
import type { LocationDevicePosition } from "@/location/contracts";
import { requestDevicePosition } from "@/location/device-position";

const ExploreLocationContext = createContext<{
  position: LocationDevicePosition | null;
  setPosition: (position: LocationDevicePosition | null) => void;
} | null>(null);

export function ExploreLocationProvider({ children }: { children: ReactNode }) {
  const { actor } = useActor();
  const { session } = useAuthSession();
  return (
    <ExploreLocationVisit key={exploreVisitScope(session, actor)}>
      {children}
    </ExploreLocationVisit>
  );
}

function ExploreLocationVisit({ children }: { children: ReactNode }) {
  const [position, setPosition] = useState<LocationDevicePosition | null>(null);
  return (
    <ExploreLocationContext.Provider value={{ position, setPosition }}>
      {children}
    </ExploreLocationContext.Provider>
  );
}

export function useExploreLocation() {
  const location = useContext(ExploreLocationContext);
  if (!location) throw new Error("Explore requires its location provider.");
  return location;
}

export function ExploreLocationPicker({
  id,
  trigger,
  selection,
  onChoose,
  onDismiss,
}: {
  id: string;
  trigger: RefObject<HTMLElement | null>;
  selection: "berlin" | "device" | null;
  onChoose: (position: LocationDevicePosition | null) => void;
  onDismiss: (restoreFocus: boolean) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const request = useRef<Promise<LocationDevicePosition> | null>(null);
  const [locating, setLocating] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(
    () => () => {
      request.current = null;
    },
    [],
  );

  useEffect(() => {
    function dismissOutside(event: Event) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panel.current?.contains(target) || trigger.current?.contains(target))
        return;
      request.current = null;
      onDismiss(false);
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      request.current = null;
      onDismiss(true);
    }

    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [onDismiss, trigger]);

  function choose(position: LocationDevicePosition | null) {
    if (!panel.current) return;
    request.current = null;
    onChoose(position);
  }

  async function locate() {
    if (request.current) return;
    const pending = requestDevicePosition();
    request.current = pending;
    setMessage("");
    setLocating(true);
    try {
      const position = await pending;
      if (request.current === pending) choose(position);
    } catch (error) {
      if (request.current !== pending) return;
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not find your location. Try again.",
      );
    } finally {
      if (request.current === pending) {
        request.current = null;
        setLocating(false);
      }
    }
  }

  return (
    <div
      ref={panel}
      id={id}
      role="group"
      aria-label="Location"
      className="explore-location-dropdown explore-location-options"
    >
      <button
        type="button"
        aria-pressed={selection === "device"}
        aria-disabled={locating}
        onClick={() => void locate()}
      >
        <LocateFixed size={19} aria-hidden="true" />
        <span>Use current location</span>
        {selection === "device" && <Check size={18} aria-hidden="true" />}
      </button>
      <button
        type="button"
        aria-pressed={selection === "berlin"}
        onClick={() => choose(null)}
      >
        <MapPin size={19} aria-hidden="true" />
        <span>Berlin</span>
        {selection === "berlin" && <Check size={18} aria-hidden="true" />}
      </button>
      {locating && <p role="status">Finding your location…</p>}
      {message && <p role="alert">{message}</p>}
    </div>
  );
}
