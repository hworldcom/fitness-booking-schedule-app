"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  CheckCircle2,
  Building2,
  LocateFixed,
  MapPin,
  MapPinOff,
  Search,
} from "lucide-react";
import {
  bookingSiteLocationKey,
  MAX_BOOKING_SITE_NEW_LOCATIONS,
  type BookingSiteLocationSelection,
} from "@/domain/booking-site-locations";
import {
  validateCoachTrainingLocationInput,
  type CoachGymOption,
  type CoachProjection,
  type CoachTrainingLocation,
  type CoachTrainingLocationInput,
} from "@/domain/coaches";
import {
  LocationSearchError,
  isPersistedLocationProvider,
  locationProviderLabel,
  searchLocations,
  type BookingSiteLocationSearchConfiguration,
  type LocationCandidate,
  type PersistedLocationProvider,
} from "@/location";
import { LocationSearchAttribution } from "@/location/components/location-search-attribution";
import type { LocationAddressSearchResult } from "@/server/location-address-search";

const LazyLocationPickerMap = dynamic(
  () =>
    import("@/location/components/location-picker-map").then(
      (module) => module.LocationPickerMap,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="coach-location-map-state" role="status">
        Loading the pin editor…
      </div>
    ),
  },
);

type LocationDraft = Readonly<{
  label: string;
  latitude: number;
  longitude: number;
  source: "manual" | "permanent-geocoding";
  provider: PersistedLocationProvider | null;
}>;

type BookingSiteGym = Readonly<{
  name: string;
  label: string;
  input: CoachTrainingLocationInput;
}>;

const gymNameLimit = 80;
const publicLocationSeparator = " — ";
const streetAddressLimit = 240 - gymNameLimit - publicLocationSeparator.length;

function initialDraft(
  location: CoachProjection["location"] | null,
): LocationDraft | null {
  if (!location) return null;
  const provider = isPersistedLocationProvider(location.provider)
    ? location.provider
    : null;
  const providerResult =
    location.source === "permanent-geocoding" && provider !== null;
  return Object.freeze({
    label: location.label,
    latitude: location.latitude,
    longitude: location.longitude,
    source: providerResult ? "permanent-geocoding" : "manual",
    provider: providerResult ? provider : null,
  });
}

function searchFailureMessage(error: unknown, manualFallback: string) {
  if (!(error instanceof LocationSearchError)) {
    return `Location search could not be completed. Try again or ${manualFallback}.`;
  }
  if (error.reason === "configuration") {
    return `Location search is not configured for this site. Try again later or ${manualFallback}.`;
  }
  if (error.reason === "quota") {
    return `Location search has reached its current request limit. Try again later or ${manualFallback}.`;
  }
  return `Location search is temporarily unavailable. Try again or ${manualFallback}.`;
}

async function searchBookingSiteLocations(
  query: string,
  kind: LocationCandidate["kind"],
  signal: AbortSignal,
) {
  const response = await fetch("/api/coach/booking-site-import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "search-location", query, kind }),
    signal,
  });
  if (!response.ok) throw new LocationSearchError("provider");
  const result: LocationAddressSearchResult = await response.json();
  if (result.status !== "ready") {
    throw new LocationSearchError(
      result.reason === "cancelled" ? "provider" : result.reason,
    );
  }
  return result.candidates;
}

export function CoachLocationPicker({
  initialLocation,
  searchConfiguration,
  suggestedAddress = "",
  purpose = "coach",
  reviewedGyms,
  savedGyms = [],
  primaryGymId,
  onLocationConfirmed,
}: {
  initialLocation: CoachProjection["location"] | null;
  searchConfiguration: BookingSiteLocationSearchConfiguration;
  suggestedAddress?: string;
  purpose?: "coach" | "gym";
  reviewedGyms?: readonly CoachGymOption[];
  savedGyms?: readonly CoachTrainingLocation[];
  primaryGymId?: string;
  onLocationConfirmed?: () => void;
}) {
  const bookingSite = reviewedGyms !== undefined;
  const providerReady =
    searchConfiguration.status === "ready" ||
    searchConfiguration.status === "server";
  const manualFallback = bookingSite
    ? 'choose "Enter address"'
    : "enter coordinates manually";
  const existing = initialDraft(initialLocation);
  const startsWithSearch =
    bookingSite ||
    (providerReady && (!existing || existing.source === "permanent-geocoding"));
  const [entryMode, setEntryMode] = useState<"facility" | "address" | "manual">(
    startsWithSearch
      ? !bookingSite && suggestedAddress
        ? "address"
        : "facility"
      : "manual",
  );
  const [draft, setDraft] = useState<LocationDraft | null>(existing);
  const [confirmed, setConfirmed] = useState(Boolean(existing));
  const [query, setQuery] = useState(
    existing?.label ?? (bookingSite ? "" : suggestedAddress.slice(0, 160)),
  );
  const [reviewedResults, setReviewedResults] = useState<
    readonly CoachGymOption[]
  >([]);
  const [selectedGym, setSelectedGym] = useState<CoachGymOption | null>(null);
  const [streetAddress, setStreetAddress] = useState("");
  const [matchedAddressId, setMatchedAddressId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<readonly LocationCandidate[]>(
    Object.freeze([]),
  );
  const [searchStatus, setSearchStatus] = useState<
    "idle" | "searching" | "empty" | "error"
  >("idle");
  const [searchMessage, setSearchMessage] = useState("");
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [newGyms, setNewGyms] = useState<readonly BookingSiteGym[]>([]);
  const [primary, setPrimary] = useState<string | number | null>(
    savedGyms.find((gym) => gym.id === primaryGymId)?.id ?? null,
  );
  const [gymAnnouncement, setGymAnnouncement] = useState("");
  const gymListTitle = useId();
  const requestRef = useRef<AbortController | null>(null);
  const entryInput = useRef<HTMLInputElement>(null);
  const moveFocus = useRef(false);

  useEffect(
    () => () => {
      requestRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    entryInput.current?.focus();
  }, [entryMode]);

  const chooseManual = () => {
    if (entryMode === "manual") return;
    requestRef.current?.abort();
    setEntryMode("manual");
    setCandidates(Object.freeze([]));
    setReviewedResults([]);
    setSelectedGym(null);
    setSearchStatus("idle");
    setSearchMessage("");
    setConfirmed(false);
    setMapUnavailable(false);
    if (bookingSite) {
      moveFocus.current = true;
      setStreetAddress(suggestedAddress.slice(0, streetAddressLimit));
      setMatchedAddressId(null);
      setDraft({
        label:
          entryMode === "facility" ? query.trim().slice(0, gymNameLimit) : "",
        latitude: Number.NaN,
        longitude: Number.NaN,
        source: "manual",
        provider: null,
      });
    } else {
      setDraft((current) =>
        current
          ? Object.freeze({ ...current, source: "manual", provider: null })
          : current,
      );
    }
  };

  const chooseSearch = (mode: "facility" | "address") => {
    if (!bookingSite && !providerReady) return;
    if (bookingSite && entryMode === mode) return;
    requestRef.current?.abort();
    if (bookingSite && entryMode !== mode) moveFocus.current = true;
    setEntryMode(mode);
    setQuery("");
    setCandidates(Object.freeze([]));
    setReviewedResults([]);
    setSelectedGym(null);
    setSearchStatus("idle");
    setSearchMessage("");
    setConfirmed(false);
    setDraft(null);
  };

  const runSearch = useCallback(async () => {
    requestRef.current?.abort();
    const manualAddressSearch = bookingSite && entryMode === "manual";
    const searchTerm = (manualAddressSearch ? streetAddress : query).trim();
    const searchReviewedGyms = bookingSite && entryMode === "facility";
    if (searchTerm.length < (searchReviewedGyms ? 2 : 3)) {
      setSearchStatus("error");
      setSearchMessage(
        searchReviewedGyms
          ? "Enter at least two characters to search for a gym."
          : "Enter at least three characters before searching.",
      );
      return;
    }
    const terms = searchTerm.toLowerCase().split(/\s+/);
    const localMatches = searchReviewedGyms
      ? (reviewedGyms?.filter((gym) => {
          const label = `${gym.name} ${gym.locationLabel}`.toLowerCase();
          return terms.every((term) => label.includes(term));
        }) ?? [])
      : [];
    if (bookingSite) {
      setReviewedResults(localMatches);
      setCandidates([]);
      setSelectedGym(null);
      if (!manualAddressSearch) {
        setDraft(null);
        setConfirmed(false);
      }
    }
    if (
      (searchConfiguration.status !== "ready" &&
        searchConfiguration.status !== "server") ||
      searchTerm.length < 3
    ) {
      setSearchStatus(localMatches.length ? "idle" : "empty");
      setSearchMessage(
        localMatches.length
          ? ""
          : providerReady
            ? 'No reviewed gyms match. Type one more character to search other venues or choose "Enter address".'
            : 'No reviewed gyms match. Choose "Enter address" to add your gym.',
      );
      return;
    }
    const request = new AbortController();
    requestRef.current = request;
    setSearchStatus("searching");
    setSearchMessage("");
    try {
      const kind = entryMode === "facility" ? "facility" : "place";
      const nextCandidates =
        searchConfiguration.status === "server"
          ? await searchBookingSiteLocations(searchTerm, kind, request.signal)
          : await searchLocations(
              searchTerm,
              searchConfiguration.apiKey,
              kind,
              request.signal,
            );
      if (request.signal.aborted) return;
      setCandidates(nextCandidates);
      const noMatches =
        nextCandidates.length === 0 && localMatches.length === 0;
      setSearchStatus(noMatches ? "empty" : "idle");
      setSearchMessage(
        noMatches
          ? entryMode === "facility"
            ? bookingSite
              ? 'No gyms or venues match. Try another name or choose "Enter address".'
              : 'No facility matched in Berlin. Refine the venue name or choose "Own address".'
            : manualAddressSearch
              ? "No address matched in Berlin. Check the street address or place a pin on the map."
              : `No address matched in Berlin. Refine the address or ${manualFallback}.`
          : "",
      );
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      setCandidates(Object.freeze([]));
      setSearchStatus("error");
      setSearchMessage(
        searchFailureMessage(
          error,
          manualAddressSearch ? "place a pin on the map" : manualFallback,
        ),
      );
    }
  }, [
    bookingSite,
    entryMode,
    manualFallback,
    providerReady,
    query,
    reviewedGyms,
    searchConfiguration,
    streetAddress,
  ]);

  const chooseReviewedGym = (gym: CoachGymOption | null) => {
    setSelectedGym(gym);
    setDraft(null);
    setConfirmed(false);
  };

  const chooseCandidate = (candidate: LocationCandidate) => {
    setSelectedGym(null);
    const location: LocationDraft = {
      label: candidate.label,
      latitude: candidate.latitude,
      longitude: candidate.longitude,
      source: "permanent-geocoding",
      provider: candidate.provider,
    };
    if (bookingSite && entryMode === "manual") {
      setStreetAddress(candidate.label.slice(0, streetAddressLimit));
      setMatchedAddressId(candidate.id);
      setDraft((current) => ({ ...location, label: current?.label ?? "" }));
    } else {
      setDraft(location);
    }
    setConfirmed(false);
    setMapUnavailable(false);
  };

  const updateManual = (
    field: "label" | "latitude" | "longitude",
    value: string,
  ) => {
    const current = draft ?? {
      label: suggestedAddress,
      latitude: Number.NaN,
      longitude: Number.NaN,
      source: "manual" as const,
      provider: null,
    };
    setDraft(
      Object.freeze({
        ...current,
        [field]:
          field === "label"
            ? value
            : value.trim() === ""
              ? Number.NaN
              : Number(value),
        source: bookingSite && field === "label" ? current.source : "manual",
        provider: bookingSite && field === "label" ? current.provider : null,
      }),
    );
    setConfirmed(false);
  };

  const changeStreetAddress = (address: string) => {
    requestRef.current?.abort();
    setStreetAddress(address);
    setMatchedAddressId(null);
    setCandidates([]);
    setSearchStatus("idle");
    setSearchMessage("");
    setDraft((current) =>
      current?.source === "permanent-geocoding"
        ? {
            ...current,
            latitude: Number.NaN,
            longitude: Number.NaN,
            source: "manual",
            provider: null,
          }
        : current,
    );
    setConfirmed(false);
  };

  const publicLocationLabel =
    bookingSite && entryMode === "manual"
      ? [draft?.label.trim(), streetAddress.trim()]
          .filter(Boolean)
          .join(publicLocationSeparator)
      : (draft?.label ?? "");

  const selectedLocationValid =
    (draft?.label.trim().length ?? 0) >= (bookingSite ? 2 : 1) &&
    Number.isFinite(draft?.latitude) &&
    Number.isFinite(draft?.longitude);

  const proposedGym = selectedGym
    ? {
        name: selectedGym.name,
        label: selectedGym.locationLabel,
        input: { kind: "gym", selectedGymId: selectedGym.id } as const,
      }
    : null;
  const independentGym = bookingSite && draft && selectedLocationValid
    ? validateCoachTrainingLocationInput({
        kind: "independent",
        publicName: entryMode === "manual"
          ? draft.label
          : draft.label.split(",")[0],
        locationLabel: publicLocationLabel,
        latitude: draft.latitude,
        longitude: draft.longitude,
        locationSource: draft.source,
        locationProvider: draft.provider,
        locationConfirmation: "confirmed",
      })
    : null;
  const proposal = proposedGym ?? (
    independentGym?.valid && independentGym.value.kind === "independent"
      ? {
          name: independentGym.value.publicName,
          label: independentGym.value.label,
          input: independentGym.value,
        }
      : null
  );
  const savedChoices = [
    ...savedGyms.map((gym) => ({
      id: gym.id,
      name: gym.publicName,
      label: gym.location.label,
      key: bookingSiteLocationKey({ ...gym.location, selectedGymId: gym.selectedGymId }),
    })),
    ...newGyms.map((gym, id) => ({
      id,
      name: gym.name,
      label: gym.label,
      key: bookingSiteLocationKey(gym.input),
    })),
  ];
  const matchingGym = proposal
    ? savedChoices.find((gym) => gym.key === bookingSiteLocationKey(proposal.input))
    : undefined;
  const selection = primary === null
    ? null
    : { primary, newLocations: newGyms.map((gym) => gym.input) } satisfies BookingSiteLocationSelection;

  function selectBookingGym(id: string | number, name: string) {
    setPrimary(id);
    setGymAnnouncement(`${name} selected for this booking site.`);
    onLocationConfirmed?.();
  }

  return (
    <div className={bookingSite ? "coach-independent-location coach-booking-location" : "coach-independent-location"}>
      {bookingSite && <h3 className="coach-location-heading">Training location</h3>}
      {(providerReady || bookingSite) && (
        <div
          className="coach-location-entry-mode"
          role="group"
          aria-label={bookingSite ? "Add a gym" : "Independent location entry method"}
        >
          <button
            type="button"
            className={entryMode === "facility" ? "active" : ""}
            aria-pressed={entryMode === "facility"}
            onClick={() => chooseSearch("facility")}
          >
            <Building2 size={15} aria-hidden="true" />{" "}
            {bookingSite ? "Find a gym" : "Facility search"}
          </button>
          <button
            type="button"
            className={
              entryMode !== "facility" ? "active" : ""
            }
            aria-pressed={entryMode !== "facility"}
            onClick={bookingSite ? chooseManual : () => chooseSearch("address")}
          >
            <MapPin size={15} aria-hidden="true" />{" "}
            {bookingSite ? "Enter address" : "Own address"}
          </button>
        </div>
      )}
      {!providerReady && !bookingSite && (
        <div
          className="coach-location-provider-note"
          role="status"
          data-location-search-configuration={searchConfiguration.status}
        >
          <MapPinOff size={18} aria-hidden="true" />
          <span>
            Facility and address search is not configured. Manual coordinates
            remain available and are stored without a provider claim.
          </span>
        </div>
      )}

      {entryMode !== "manual" && (providerReady || bookingSite) ? (
        <div className="coach-location-search">
          <label className="coach-field coach-field-wide">
            <span>
              {entryMode === "facility"
                ? bookingSite
                  ? "Search for a gym"
                  : "Search for a facility in Berlin"
                : "Find your training address in Berlin"}
            </span>
            <div className="coach-location-search-row">
              <input
                ref={entryInput}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  if (bookingSite) {
                    requestRef.current?.abort();
                    setSelectedGym(null);
                    setDraft(null);
                    setCandidates([]);
                    setReviewedResults([]);
                    setSearchStatus("idle");
                    setSearchMessage("");
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  void runSearch();
                }}
                maxLength={160}
                placeholder={
                  entryMode === "facility"
                    ? bookingSite
                      ? "Enter the gym name"
                      : "For example: Chimosa or Futurium"
                    : "For example: Linienstraße 127, Berlin"
                }
                autoComplete={
                  entryMode === "address" ? "street-address" : "off"
                }
              />
              <button
                className="button secondary"
                type="button"
                onClick={() => void runSearch()}
                disabled={searchStatus === "searching"}
              >
                <Search size={15} aria-hidden="true" />
                {searchStatus === "searching" ? "Searching…" : "Search"}
              </button>
            </div>
            <small>
              {bookingSite
                ? providerReady
                  ? "Search by name for venues in Berlin."
                  : reviewedGyms.length
                    ? 'External search is unavailable. Search MovX gyms or choose "Enter address".'
                    : 'Gym search is unavailable. Choose "Enter address" to add your gym.'
                : entryMode === "facility"
                  ? "Search by name for any facility within Berlin. If yours is missing, choose Own address."
                  : purpose === "gym"
                    ? "Search for your gym’s address within Berlin, then select and confirm it. You can also enter coordinates manually."
                    : "Search for your own meeting address within Berlin, then select and confirm it. You can also enter coordinates manually."}
            </small>
            {providerReady && (
              <small>
                <LocationSearchAttribution />
              </small>
            )}
          </label>

          {!bookingSite && entryMode === "address" && (
            <button
              className="button secondary"
              type="button"
              onClick={chooseManual}
            >
              <LocateFixed size={15} aria-hidden="true" />{" "}
              Enter coordinates manually
            </button>
          )}

          {searchMessage && (
            <p
              className={`coach-location-search-message ${searchStatus}`}
              role={searchStatus === "error" ? "alert" : "status"}
            >
              {searchMessage}
            </p>
          )}
          {(reviewedResults.length > 0 || candidates.length > 0) && (
            <div
              className="coach-location-candidates"
              aria-label="Location results"
            >
              {reviewedResults.map((gym) => (
                <button
                  type="button"
                  key={gym.id}
                  className={selectedGym?.id === gym.id ? "selected" : ""}
                  aria-pressed={selectedGym?.id === gym.id}
                  onClick={() => chooseReviewedGym(gym)}
                >
                  <Building2 size={16} aria-hidden="true" />
                  <span>
                    <strong>{gym.name}</strong>
                    <small>Reviewed gym · {gym.locationLabel}</small>
                  </span>
                </button>
              ))}
              {candidates.map((candidate) => (
                <button
                  type="button"
                  key={candidate.id}
                  className={
                    draft?.label === candidate.label &&
                    draft.latitude === candidate.latitude &&
                    draft.longitude === candidate.longitude
                      ? "selected"
                      : ""
                  }
                  onClick={() => chooseCandidate(candidate)}
                >
                  {candidate.kind === "facility" ? (
                    <Building2 size={16} aria-hidden="true" />
                  ) : (
                    <MapPin size={16} aria-hidden="true" />
                  )}
                  <span>
                    <strong>{candidate.label}</strong>
                    <small>
                      {candidate.kind === "facility"
                        ? "Facility"
                        : "Address or public place"}
                      {!bookingSite &&
                        ` · ${candidate.latitude.toFixed(6)}, ${candidate.longitude.toFixed(6)}`}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}

          {reviewedGyms && (
            <label className="coach-field coach-field-wide">
              <span>Select an existing MovX gym</span>
              <select
                value={selectedGym?.id ?? ""}
                disabled={reviewedGyms.length === 0}
                onChange={(event) =>
                  chooseReviewedGym(
                    reviewedGyms.find((gym) => gym.id === event.target.value) ??
                      null,
                  )
                }
              >
                <option value="">
                  {reviewedGyms.length ? "Choose a gym" : "No MovX gyms available"}
                </option>
                {reviewedGyms.map((gym) => (
                  <option key={gym.id} value={gym.id}>
                    {gym.name} — {gym.locationLabel}
                  </option>
                ))}
              </select>
            </label>
          )}

          {draft?.source === "permanent-geocoding" && draft.provider && (
            <div className="coach-location-confirmation">
              <div className="coach-location-confirmation-copy">
                <span>Selected public location</span>
                <strong>{draft.label}</strong>
                {!bookingSite && (
                  <small>
                    {draft.latitude.toFixed(6)}, {draft.longitude.toFixed(6)} ·
                    stored {locationProviderLabel(draft.provider)} result
                  </small>
                )}
              </div>
              {!mapUnavailable ? (
                <LazyLocationPickerMap
                  latitude={draft.latitude}
                  longitude={draft.longitude}
                  onMove={({ latitude, longitude }) => {
                    setDraft(Object.freeze({ ...draft, latitude, longitude }));
                    setConfirmed(false);
                  }}
                  onUnavailable={() => setMapUnavailable(true)}
                />
              ) : (
                <div
                  className="coach-location-map-state unavailable"
                  role="status"
                >
                  {bookingSite
                    ? "The map could not load. You can still add the selected gym."
                    : "The interactive pin could not load. You may keep the selected result or switch to manual coordinates."}
                </div>
              )}
              {!mapUnavailable && (
                <p>
                  {bookingSite
                    ? "Adjust the pin if needed before adding the gym."
                    : `Drag the pin to clarify ${purpose === "gym" ? "the gym entrance" : "the coach-selected meeting point"}, then confirm what will be public.`}
                </p>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="coach-independent-fields">
          <label className="coach-field coach-field-wide">
            <span>{bookingSite ? "Gym name" : "Public location label"}</span>
            <input
              ref={entryInput}
              value={draft?.label ?? suggestedAddress}
              onChange={(event) => updateManual("label", event.target.value)}
              maxLength={bookingSite ? gymNameLimit : 240}
              placeholder={
                bookingSite
                  ? "Enter the gym name"
                  : "For example: Tempelhofer Feld — main entrance"
              }
              required={!bookingSite}
            />
          </label>
          {bookingSite ? (
            <div className="coach-field-wide coach-location-search">
              <label className="coach-field">
                <span>Street address</span>
                <div className="coach-location-search-row">
                  <input
                    value={streetAddress}
                    onChange={(event) =>
                      changeStreetAddress(event.target.value)
                    }
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      if (providerReady) void runSearch();
                    }}
                    autoComplete="street-address"
                    maxLength={streetAddressLimit}
                    placeholder="Street and house number"
                  />
                  {providerReady && (
                    <button
                      className="button secondary"
                      type="button"
                      disabled={
                        streetAddress.trim().length < 3 ||
                        searchStatus === "searching"
                      }
                      onClick={() => void runSearch()}
                    >
                      {searchStatus === "searching"
                        ? "Finding address…"
                        : "Find address"}
                    </button>
                  )}
                </div>
                <small>
                  {providerReady
                    ? "Choose a matching address or place the pin on the map."
                    : "Place the pin on the map. You can also add a street address for visitors."}
                </small>
                {providerReady && (
                  <small>
                    <LocationSearchAttribution />
                  </small>
                )}
              </label>
              {searchMessage && (
                <p
                  className={`coach-location-search-message ${searchStatus}`}
                  role={searchStatus === "error" ? "alert" : "status"}
                >
                  {searchMessage}
                </p>
              )}
              {candidates.length > 0 && (
                <div
                  className="coach-location-candidates"
                  aria-label="Address matches"
                >
                  {candidates.map((candidate) => (
                    <button
                      key={candidate.id}
                      type="button"
                      className={
                        matchedAddressId === candidate.id ? "selected" : ""
                      }
                      aria-pressed={matchedAddressId === candidate.id}
                      onClick={() => chooseCandidate(candidate)}
                    >
                      <MapPin size={16} aria-hidden="true" />
                      <span>{candidate.label}</span>
                    </button>
                  ))}
                </div>
              )}
              {mapUnavailable ? (
                <>
                  <div
                    className="coach-location-map-state unavailable"
                    role="status"
                  >
                    {draft?.source === "permanent-geocoding"
                      ? "The map could not load. You can still add the selected address."
                      : "The map could not load. Retry the map or find the street address if search is available."}
                  </div>
                  <button
                    className="button secondary"
                    type="button"
                    onClick={() => setMapUnavailable(false)}
                  >
                    Retry map
                  </button>
                </>
              ) : (
                <LazyLocationPickerMap
                  key={matchedAddressId ?? "manual"}
                  latitude={
                    Number.isFinite(draft?.latitude)
                      ? draft?.latitude
                      : undefined
                  }
                  longitude={
                    Number.isFinite(draft?.longitude)
                      ? draft?.longitude
                      : undefined
                  }
                  placePin
                  onMove={({ latitude, longitude }) => {
                    setDraft((current) => ({
                      label: current?.label ?? suggestedAddress,
                      latitude,
                      longitude,
                      source: "manual",
                      provider: null,
                    }));
                    setConfirmed(false);
                  }}
                  onUnavailable={() => setMapUnavailable(true)}
                />
              )}
            </div>
          ) : (
            <>
              <label className="coach-field">
                <span>Latitude</span>
                <input
                  type="number"
                  step="0.000001"
                  min="-90"
                  max="90"
                  value={
                    Number.isFinite(draft?.latitude) ? draft?.latitude : ""
                  }
                  onChange={(event) =>
                    updateManual("latitude", event.target.value)
                  }
                  required
                />
              </label>
              <label className="coach-field">
                <span>Longitude</span>
                <input
                  type="number"
                  step="0.000001"
                  min="-180"
                  max="180"
                  value={
                    Number.isFinite(draft?.longitude) ? draft?.longitude : ""
                  }
                  onChange={(event) =>
                    updateManual("longitude", event.target.value)
                  }
                  required
                />
              </label>
            </>
          )}
        </div>
      )}

      {bookingSite ? (
        <>
          {proposal && (
            <div className="coach-booking-gym-row coach-booking-gym-proposal">
              <div>
                <strong>{proposal.name}</strong>
                {proposal.label !== proposal.name && <small>{proposal.label}</small>}
              </div>
              <button
                type="button"
                className="button secondary"
                disabled={!matchingGym && newGyms.length >= MAX_BOOKING_SITE_NEW_LOCATIONS}
                onClick={() => {
                  if (matchingGym) {
                    selectBookingGym(matchingGym.id, matchingGym.name);
                    return;
                  }
                  setNewGyms([...newGyms, proposal]);
                  selectBookingGym(newGyms.length, proposal.name);
                }}
              >
                {matchingGym ? "Use gym" : "Add to your gyms"}
              </button>
            </div>
          )}
          {newGyms.length >= MAX_BOOKING_SITE_NEW_LOCATIONS && (
            <p role="status">You can add more gyms after setup.</p>
          )}
          {selection && (
            <input type="hidden" name="bookingSiteLocations" value={JSON.stringify(selection)} />
          )}
          <section className="coach-booking-gyms" aria-labelledby={gymListTitle}>
            <h4 id={gymListTitle}>Your gyms</h4>
            {savedChoices.length ? (
              <ul>
                {savedChoices.map((gym) => (
                  <li className="coach-booking-gym-row" key={gym.id}>
                    <div>
                      <strong>{gym.name}</strong>
                      {gym.label !== gym.name && <small>{gym.label}</small>}
                    </div>
                    {primary === gym.id ? (
                      <small className="coach-booking-gym-primary">
                        <CheckCircle2 size={15} aria-hidden="true" />
                        Used for this booking site
                      </small>
                    ) : (
                      <button
                        type="button"
                        className="button secondary"
                        aria-label={`Use gym: ${gym.name}`}
                        onClick={() => selectBookingGym(gym.id, gym.name)}
                      >
                        Use gym
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Choose a gym to use on your booking site.</p>
            )}
            {newGyms.length > 0 && <p>New gyms are saved with your booking site.</p>}
            <span className="sr-only" role="status">{gymAnnouncement}</span>
          </section>
        </>
      ) : (
        <>
          <input type="hidden" name="locationLabel" value={publicLocationLabel} />
          <input
            type="hidden"
            name="latitude"
            value={Number.isFinite(draft?.latitude) ? draft?.latitude : ""}
          />
          <input
            type="hidden"
            name="longitude"
            value={Number.isFinite(draft?.longitude) ? draft?.longitude : ""}
          />
          <input
            type="hidden"
            name="locationSource"
            value={
              draft?.source ??
              (entryMode !== "manual" ? "permanent-geocoding" : "manual")
            }
          />
          <input
            type="hidden"
            name="locationProvider"
            value={draft?.provider ?? ""}
          />
          <input
            type="hidden"
            name="locationConfirmation"
            value={confirmed ? "confirmed" : ""}
          />

          <div
            className={`coach-location-confirm ${confirmed ? "confirmed" : ""}`}
          >
            <div>
              {confirmed ? (
                <CheckCircle2 size={19} aria-hidden="true" />
              ) : (
                <MapPin size={19} aria-hidden="true" />
              )}
              <span>
                {confirmed
                  ? "Public location confirmed."
                  : "Confirm the exact label and pin before saving."}
              </span>
            </div>
            <button
              type="button"
              className="button secondary"
              disabled={!selectedLocationValid || confirmed}
              onClick={() => {
                setConfirmed(true);
                onLocationConfirmed?.();
              }}
            >
              {confirmed ? "Confirmed" : "Confirm public location"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
