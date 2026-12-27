import type { BookingSiteImportDetails } from "@/domain/booking-site-import";
import {
  COACH_DISCIPLINES,
  type CoachGymOption,
  type CoachProjection,
} from "@/domain/coaches";
import { isWebsiteRecord, isWebsiteRevision } from "@/domain/coach-website";
import type { BookingSiteLocationSearchConfiguration } from "@/location";
import { normalizeProfileImageInBrowser } from "@/profile-images/browser-normalization";
import { isProfileImageMutationSnapshot } from "@/profile-images/contracts";
import { bookingSiteDraftImageFile } from "./booking-site-draft";
import { CoachLocationPicker } from "./coach-location-picker";

export function bookingSiteProfileForm(
  details: BookingSiteImportDetails,
  coach: CoachProjection | null,
  scope: string,
  form = new FormData(),
) {
  if (!form.has("displayName"))
    form.set("displayName", details.displayName ?? coach?.displayName ?? "");
  if (!form.has("bio")) form.set("bio", details.bio ?? coach?.bio ?? "");
  form.set("setupScope", scope);
  form.set("timezone", coach?.timezone ?? "Europe/Berlin");
  if (coach) {
    form.delete("disciplines");
    for (const discipline of coach.disciplines)
      form.append("disciplines", discipline);
    const location = coach.location;
    const geocoded = location.source === "permanent-geocoding";
    form.set("selectedGymId", coach.selectedGymId ?? "");
    form.set("locationLabel", location.label);
    form.set("latitude", String(location.latitude));
    form.set("longitude", String(location.longitude));
    form.set("locationSource", geocoded ? "permanent-geocoding" : "manual");
    form.set("locationProvider", geocoded ? (location.provider ?? "") : "");
    form.set("locationConfirmation", "confirmed");
  }
  return form;
}

export function BookingSiteFinishFields({
  coach,
  gyms,
  searchConfiguration,
  details,
  disabled,
  onLocationConfirmed,
}: {
  coach: CoachProjection | null;
  gyms: readonly CoachGymOption[];
  searchConfiguration: BookingSiteLocationSearchConfiguration;
  details: BookingSiteImportDetails;
  disabled: boolean;
  onLocationConfirmed: () => void;
}) {
  return (
    <fieldset className="booking-site-finish-fields" disabled={disabled}>
      <label className="coach-field">
        <span>Public name</span>
        <input
          name="displayName"
          defaultValue={details.displayName ?? coach?.displayName ?? ""}
          required
          minLength={2}
          maxLength={80}
        />
      </label>
      <label className="coach-field">
        <span>Description</span>
        <textarea
          name="bio"
          defaultValue={details.bio ?? coach?.bio ?? ""}
          required
          minLength={40}
          maxLength={1200}
          rows={4}
        />
        <small>40–1,200 characters.</small>
      </label>
      {!coach && (
        <fieldset className="coach-discipline-fieldset">
          <legend>Disciplines</legend>
          <p>Choose one to four.</p>
          <div>
            {COACH_DISCIPLINES.map((discipline) => (
              <label key={discipline}>
                <input
                  type="checkbox"
                  name="disciplines"
                  value={discipline}
                />
                <span>{discipline}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <CoachLocationPicker
        initialLocation={null}
        searchConfiguration={searchConfiguration}
        suggestedAddress={details.address ?? ""}
        reviewedGyms={gyms}
        savedGyms={coach?.locations.filter((gym) => gym.status === "active")}
        primaryGymId={coach?.primaryLocationId}
        onLocationConfirmed={onLocationConfirmed}
      />
    </fieldset>
  );
}

export async function saveBookingSiteLogo(url: string, scope: string) {
  const body = await normalizeProfileImageInBrowser(
    bookingSiteDraftImageFile(url),
  );
  const response = await fetch("/api/coach/portrait", {
    method: "POST",
    headers: { "content-type": body.type, "x-booking-site-scope": scope },
    body,
  });
  const result: unknown = await response.json();
  if (
    !response.ok ||
    !isProfileImageMutationSnapshot(result) ||
    result.status !== "saved" ||
    !result.imageUrl
  )
    throw new Error("Logo save did not complete");
}

export async function saveBookingSiteCover(url: string, scope: string) {
  const headers = { "x-booking-site-scope": scope };
  const current = await fetch("/api/coach/website", {
    headers,
    cache: "no-store",
  });
  const result: unknown = await current.json();
  if (
    !current.ok ||
    !isWebsiteRecord(result) ||
    result.status !== "ready" ||
    !isWebsiteRecord(result.website) ||
    !isWebsiteRevision(result.website.revision)
  )
    throw new Error("Cover revision was unavailable");
  const body = bookingSiteDraftImageFile(url);
  const response = await fetch("/api/coach/website/banner", {
    method: "POST",
    headers: {
      ...headers,
      "content-type": body.type,
      "if-match": `"${result.website.revision}"`,
    },
    body,
  });
  const saved: unknown = await response.json();
  if (!response.ok || !isWebsiteRecord(saved) || saved.status !== "saved")
    throw new Error("Cover save did not complete");
}
