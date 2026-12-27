"use server";

import { revalidatePath } from "next/cache";
import { parseBookingSiteLocationSelection } from "@/domain/booking-site-locations";
import { validateCoachApplicationContact } from "@/domain/coach-application-contact";
import {
  isCoachTrainingLocationId,
  validateCoachProfileInput,
  validateCoachTrainingLocationInput,
} from "@/domain/coaches";
import {
  createOwnedCoachTrainingLocation,
  deactivateOwnedCoachTrainingLocation,
  publishOwnedBookingSite,
  saveOwnedCoachProfile,
  setOwnedCoachPrimaryLocation,
  updateOwnedCoachTrainingLocation,
} from "@/server/coaches/service";

export type CoachProfileActionState = Readonly<{
  status: "idle" | "saved" | "invalid" | "conflict" | "unavailable";
  message: string;
  errors: readonly string[];
  slug?: string;
  contactRevision?: number;
  bookingSiteVersion?: string;
}>;

export type CoachTrainingLocationActionState = Readonly<{
  status: "idle" | "saved" | "invalid" | "conflict" | "unavailable";
  message: string;
  errors: readonly string[];
}>;

type CoachTrainingLocationMutationResult = Awaited<
  ReturnType<typeof createOwnedCoachTrainingLocation>
>;

function isTimestamp(value: FormDataEntryValue | null): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    Number.isFinite(Date.parse(value))
  );
}

function trainingLocationInput(formData: FormData) {
  return validateCoachTrainingLocationInput({
    kind: formData.get("kind"),
    selectedGymId: formData.get("selectedGymId"),
    publicName: formData.get("publicName"),
    locationLabel: formData.get("locationLabel"),
    latitude: formData.get("latitude"),
    longitude: formData.get("longitude"),
    locationSource: formData.get("locationSource"),
    locationProvider: formData.get("locationProvider"),
    locationConfirmation: formData.get("locationConfirmation"),
  });
}

function revalidateCoachLocationPaths(slug?: string) {
  revalidatePath("/[handle]", "page");
  revalidatePath("/profile/coach");
  revalidatePath("/explore");
  if (slug) revalidatePath(`/coaches/${slug}`);
}

function mutationResult(
  result: CoachTrainingLocationMutationResult,
  savedMessage: string,
): CoachTrainingLocationActionState {
  if (result.status !== "authorized") {
    return Object.freeze({
      status: "unavailable",
      message:
        result.status === "signed-out"
          ? "Your sign-in expired. Sign in again before changing locations."
          : result.status === "forbidden"
            ? "This account is not authorized to change coach locations."
            : "MovX could not verify and save the location right now.",
      errors: Object.freeze([]),
    });
  }
  if (result.outcome === "conflict") {
    return Object.freeze({
      status: "conflict",
      message:
        "This profile changed after the page loaded. Your input is still here; reload the current locations before trying again.",
      errors: Object.freeze([]),
    });
  }

  revalidateCoachLocationPaths(result.slug);
  return Object.freeze({
    status: "saved",
    message: savedMessage,
    errors: Object.freeze([]),
  });
}

export async function createCoachTrainingLocationAction(
  _previousState: CoachTrainingLocationActionState,
  formData: FormData,
): Promise<CoachTrainingLocationActionState> {
  const validation = trainingLocationInput(formData);
  if (!validation.valid) {
    return Object.freeze({
      status: "invalid",
      message: "Review the location details before saving.",
      errors: validation.errors,
    });
  }
  return mutationResult(
    await createOwnedCoachTrainingLocation(validation.value),
    "Training location added.",
  );
}

export async function updateCoachTrainingLocationAction(
  _previousState: CoachTrainingLocationActionState,
  formData: FormData,
): Promise<CoachTrainingLocationActionState> {
  const locationId = formData.get("locationId");
  const expectedUpdatedAt = formData.get("expectedUpdatedAt");
  const validation = trainingLocationInput(formData);
  if (
    typeof locationId !== "string" ||
    !isCoachTrainingLocationId(locationId) ||
    !isTimestamp(expectedUpdatedAt)
  ) {
    return Object.freeze({
      status: "conflict",
      message: "Reload the profile before editing this location.",
      errors: Object.freeze([]),
    });
  }
  if (!validation.valid) {
    return Object.freeze({
      status: "invalid",
      message: "Review the location details before saving.",
      errors: validation.errors,
    });
  }
  return mutationResult(
    await updateOwnedCoachTrainingLocation(
      locationId,
      expectedUpdatedAt,
      validation.value,
    ),
    "Training location updated.",
  );
}

export async function setCoachPrimaryLocationAction(
  _previousState: CoachTrainingLocationActionState,
  formData: FormData,
): Promise<CoachTrainingLocationActionState> {
  const locationId = formData.get("locationId");
  const expectedUpdatedAt = formData.get("expectedUpdatedAt");
  const primaryLocationId = formData.get("primaryLocationId");
  const primaryUpdatedAt = formData.get("primaryUpdatedAt");
  if (
    typeof locationId !== "string" ||
    !isCoachTrainingLocationId(locationId) ||
    !isTimestamp(expectedUpdatedAt) ||
    typeof primaryLocationId !== "string" ||
    !isCoachTrainingLocationId(primaryLocationId) ||
    !isTimestamp(primaryUpdatedAt)
  ) {
    return Object.freeze({
      status: "conflict",
      message: "Reload the profile before changing the primary location.",
      errors: Object.freeze([]),
    });
  }
  return mutationResult(
    await setOwnedCoachPrimaryLocation(
      locationId,
      expectedUpdatedAt,
      primaryLocationId,
      primaryUpdatedAt,
    ),
    "Primary training location changed.",
  );
}

export async function deactivateCoachTrainingLocationAction(
  _previousState: CoachTrainingLocationActionState,
  formData: FormData,
): Promise<CoachTrainingLocationActionState> {
  const locationId = formData.get("locationId");
  const expectedUpdatedAt = formData.get("expectedUpdatedAt");
  const replacementId = formData.get("replacementId");
  const replacementUpdatedAt = formData.get("replacementUpdatedAt");
  if (
    typeof locationId !== "string" ||
    !isCoachTrainingLocationId(locationId) ||
    !isTimestamp(expectedUpdatedAt)
  ) {
    return Object.freeze({
      status: "conflict",
      message: "Reload the profile before deactivating this location.",
      errors: Object.freeze([]),
    });
  }

  let replacement: Readonly<{ id: string; expectedUpdatedAt: string }> | null =
    null;
  if (replacementId || replacementUpdatedAt) {
    if (
      typeof replacementId !== "string" ||
      !isCoachTrainingLocationId(replacementId) ||
      !isTimestamp(replacementUpdatedAt)
    ) {
      return Object.freeze({
        status: "invalid",
        message: "Choose a current active replacement location.",
        errors: Object.freeze([]),
      });
    }
    replacement = Object.freeze({
      id: replacementId,
      expectedUpdatedAt: replacementUpdatedAt,
    });
  }

  return mutationResult(
    await deactivateOwnedCoachTrainingLocation(
      locationId,
      expectedUpdatedAt,
      replacement,
    ),
    "Training location deactivated. Future open availability there was withdrawn; booking history was retained.",
  );
}

export async function updateCoachProfileAction(
  _previousState: CoachProfileActionState,
  formData: FormData,
): Promise<CoachProfileActionState> {
  return persistCoachProfile(formData);
}

export async function createBookingSiteProfileAction(
  formData: FormData,
): Promise<CoachProfileActionState> {
  const scope = formData.get("setupScope");
  if (typeof scope !== "string" || !scope || scope.length > 160)
    return { status: "invalid", message: "Reload to verify your coach access.", errors: [] };
  return persistCoachProfile(formData, scope);
}

export async function publishBookingSiteAction(scope: string, version: string | null) {
  if (
    typeof scope !== "string" || !scope || scope.length > 160 ||
    (version !== null && (typeof version !== "string" || !/^[0-9a-f]{64}$/.test(version)))
  )
    return { status: "forbidden" as const };
  const result = await publishOwnedBookingSite(scope, version);
  if (result.status === "live") {
    revalidatePath("/profile/coach");
    revalidatePath("/coach/get-started");
    revalidatePath(`/coaches/${result.slug}`);
    revalidatePath("/[handle]", "page");
  }
  return result;
}

async function persistCoachProfile(
  formData: FormData,
  setupScope?: string,
): Promise<CoachProfileActionState> {
  const rawSelection = setupScope === undefined ? null : formData.get("bookingSiteLocations");
  const selection = rawSelection === null ? null : parseBookingSiteLocationSelection(rawSelection);
  if (rawSelection !== null && !selection) {
    return { status: "invalid", message: "Review the gyms selected for this booking site.", errors: [] };
  }
  const primary = typeof selection?.primary === "number"
    ? selection.newLocations[selection.primary]
    : null;
  const location = primary?.kind === "gym"
    ? { selectedGymId: primary.selectedGymId }
    : primary
      ? {
          locationLabel: primary.label,
          latitude: primary.latitude,
          longitude: primary.longitude,
          locationSource: primary.source,
          locationProvider: primary.provider,
          locationConfirmation: "confirmed",
        }
      : {
          selectedGymId: formData.get("selectedGymId"),
          locationLabel: formData.get("locationLabel"),
          latitude: formData.get("latitude"),
          longitude: formData.get("longitude"),
          locationSource: formData.get("locationSource"),
          locationProvider: formData.get("locationProvider"),
          locationConfirmation: formData.get("locationConfirmation"),
        };
  const validation = validateCoachProfileInput({
    displayName: formData.get("displayName"),
    bio: formData.get("bio"),
    disciplines: formData.getAll("disciplines"),
    timezone: formData.get("timezone"),
    visibility: setupScope === undefined ? formData.get("visibility") : "hidden",
    ...location,
  });
  if (!validation.valid) {
    return Object.freeze({
      status: "invalid",
      message: "Review the highlighted profile details.",
      errors: validation.errors,
    });
  }

  let contact;
  if (setupScope === undefined && formData.has("applicationContactRevision")) {
    const validated = validateCoachApplicationContact({
      phoneNumber: formData.get("phoneNumber"),
      instagramUrl: formData.get("instagramUrl"),
      facebookUrl: formData.get("facebookUrl"),
      linkedinUrl: formData.get("linkedinUrl"),
    });
    const rawRevision = formData.get("applicationContactRevision");
    const revision =
      typeof rawRevision === "string" &&
      /^(0|[1-9][0-9]{0,6})$/.test(rawRevision)
        ? Number(rawRevision)
        : -1;
    if (!validated.valid || revision < 0 || revision > 1000000) {
      return Object.freeze({
        status: "invalid",
        message: "Review your application contact details.",
        errors: validated.valid
          ? Object.freeze([
              "Reload the application before saving contact details.",
            ])
          : validated.errors,
      });
    }
    contact = { details: validated.value, expectedRevision: revision };
  }
  const result = await saveOwnedCoachProfile(validation.value, contact, setupScope, selection);
  if (result.status !== "authorized") {
    return Object.freeze({
      status: "unavailable",
      message:
        result.status === "signed-out"
          ? "Your sign-in expired. Sign in again before saving."
          : result.status === "forbidden"
            ? "This account is not authorized to change that coach profile."
            : "MovX could not verify and save the coach profile right now.",
      errors: Object.freeze([]),
    });
  }

  if (result.outcome === "setup-access-changed" || result.outcome === "setup-already-public")
    return {
      status: "conflict",
      message: result.outcome === "setup-already-public"
        ? "This booking site is already public. Open your coach profile to make changes."
        : "Your coach access changed. Reopen booking site setup to continue.",
      errors: [],
    };

  if (result.outcome === "setup-location-conflict") {
    return {
      status: "conflict",
      message: "A gym could not be saved or is no longer available. Review your selection and try again.",
      errors: [],
    };
  }

  if (result.outcome === "application-required") {
    return Object.freeze({
      status: "unavailable",
      message: "Submit a coach application before creating a coach profile.",
      errors: Object.freeze([]),
    });
  }

  if (result.outcome === "approval-required") {
    return Object.freeze({
      status: "unavailable",
      message:
        "This coach application is not approved for public visibility. The draft was not saved as public.",
      errors: Object.freeze([]),
    });
  }

  if (
    result.outcome === "contact-required" ||
    result.outcome === "contact-conflict"
  ) {
    return Object.freeze({
      status: result.outcome === "contact-conflict" ? "conflict" : "invalid",
      message:
        result.outcome === "contact-conflict"
          ? "Your contact details changed in another tab. Your input is still here; copy it and reload the application before saving again."
          : "Complete your contact phone number before submitting the application.",
      errors: Object.freeze([]),
    });
  }

  revalidatePath("/explore");
  revalidatePath(`/coaches/${result.slug}`);
  revalidatePath("/[handle]", "page");
  revalidatePath("/profile/coach");
  if (setupScope !== undefined) revalidatePath("/coach/get-started");
  return Object.freeze({
    status: "saved",
    message: "Coach profile saved.",
    errors: Object.freeze([]),
    slug: result.slug,
    ...(result.bookingSiteVersion ? { bookingSiteVersion: result.bookingSiteVersion } : {}),
    ...(result.contactRevision
      ? { contactRevision: result.contactRevision }
      : {}),
  });
}
