import {
  isCoachTrainingLocationId,
  validateCoachTrainingLocationInput,
  type CoachTrainingLocationInput,
} from "./coaches";

export const MAX_BOOKING_SITE_NEW_LOCATIONS = 20;

export type BookingSiteLocationSelection = Readonly<{
  newLocations: readonly CoachTrainingLocationInput[];
  /** A saved location ID or an index into newLocations. */
  primary: string | number;
}>;

export function bookingSiteLocationKey(location: {
  selectedGymId?: string | null;
  label?: string;
  latitude?: number;
  longitude?: number;
}) {
  if (location.selectedGymId) return location.selectedGymId;
  return JSON.stringify([
    location.label?.trim().replace(/\s+/g, " ").toLowerCase(),
    location.latitude?.toFixed(6),
    location.longitude?.toFixed(6),
  ]);
}

export function parseBookingSiteLocationSelection(value: FormDataEntryValue) {
  if (typeof value !== "string" || value.length > 32_000) return null;
  try {
    const selection = JSON.parse(value);
    if (
      !selection ||
      !Array.isArray(selection.newLocations) ||
      selection.newLocations.length > MAX_BOOKING_SITE_NEW_LOCATIONS
    ) return null;

    const primary: unknown = selection.primary;
    if (typeof primary === "string") {
      if (!isCoachTrainingLocationId(primary)) return null;
    } else if (
      typeof primary !== "number" ||
      !Number.isInteger(primary) ||
      primary < 0 ||
      primary >= selection.newLocations.length
    ) return null;

    const newLocations: CoachTrainingLocationInput[] = [];
    for (const location of selection.newLocations) {
      if (!location || typeof location !== "object") return null;
      const validated = validateCoachTrainingLocationInput({
        kind: location.kind,
        selectedGymId: location.selectedGymId,
        publicName: location.publicName,
        locationLabel: location.label,
        latitude: location.latitude,
        longitude: location.longitude,
        locationSource: location.source,
        locationProvider: location.provider,
        locationConfirmation: "confirmed",
      });
      if (!validated.valid) return null;
      newLocations.push(validated.value);
    }
    return { newLocations, primary } satisfies BookingSiteLocationSelection;
  } catch {
    return null;
  }
}
