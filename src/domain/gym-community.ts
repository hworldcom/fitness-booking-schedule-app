import { validateCoachApplicationContact } from "./coach-application-contact";
import { isCanonicalUuid } from "./coach-bookings";
import {
  COACH_DISCIPLINES,
  validateCoachTrainingLocationInput,
  type CoachDiscipline,
} from "./coaches";

export const CREATE_COMMUNITY_PATH = "/create-community";
export const GYM_APPLICATION_PATH = `${CREATE_COMMUNITY_PATH}/gym`;
export const GYM_APPLICATION_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "suspended",
] as const;
export type GymApplicationStatus = (typeof GYM_APPLICATION_STATUSES)[number];

export type PublicGymCommunity = Readonly<{
  id: string;
  publicSlug?: string;
  name: string;
  description: string;
  disciplines: readonly CoachDiscipline[];
  locationLabel: string;
  latitude: number;
  longitude: number;
}>;
export type OwnedGymApplication = PublicGymCommunity &
  Readonly<{
    status: GymApplicationStatus;
    revision: number;
    published: boolean;
    phoneNumber: string;
    decisionReason: string | null;
  }>;
export type GymApplicationInput = Omit<
  PublicGymCommunity,
  "id" | "publicSlug"
> &
  Readonly<{
    expectedRevision: number;
    phoneNumber: string;
  }>;

export const gymCommunityPath = (id: string) => `/gyms/${id}`;
export function isGymProfilePath(path: string) {
  const prefix = "/gyms/";
  if (!path.startsWith(prefix)) return false;
  const id = path.slice(prefix.length);
  return isCanonicalUuid(id) || isGymPublicSlug(id);
}

export function isGymPublicSlug(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 64 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) &&
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
  );
}

export function gymProfilePath({
  id,
  publicSlug,
}: Pick<PublicGymCommunity, "id" | "publicSlug">) {
  return gymCommunityPath(isGymPublicSlug(publicSlug) ? publicSlug : id);
}
const plainText = (value: FormDataEntryValue | null) =>
  typeof value === "string" &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
    ? value.trim().replace(/\s+/gu, " ")
    : "";

export function gymApplicationRevision(value: unknown) {
  return typeof value === "string" && /^(?:0|[1-9]\d{0,5})$/.test(value)
    ? Number(value)
    : null;
}

export function validateGymApplication(
  form: FormData,
):
  | { input: GymApplicationInput; errors?: never }
  | { errors: readonly string[]; input?: never } {
  const fields = [
    "expectedRevision",
    "name",
    "description",
    "phoneNumber",
    "locationLabel",
    "latitude",
    "longitude",
    "locationSource",
    "locationProvider",
    "locationConfirmation",
  ];
  if (fields.some((key) => form.getAll(key).length !== 1))
    return { errors: ["Review the application details and try again."] };
  const expectedRevision = gymApplicationRevision(form.get("expectedRevision"));
  const name = plainText(form.get("name"));
  const description = plainText(form.get("description"));
  const disciplines = form.getAll("discipline");
  const selected = COACH_DISCIPLINES.filter((discipline) =>
    disciplines.includes(discipline),
  );
  const phone = validateCoachApplicationContact({
    phoneNumber: form.get("phoneNumber"),
    instagramUrl: null,
    facebookUrl: null,
    linkedinUrl: null,
  });
  const location = validateCoachTrainingLocationInput({
    kind: "independent",
    publicName: name,
    locationLabel: form.get("locationLabel"),
    latitude: form.get("latitude"),
    longitude: form.get("longitude"),
    locationSource: form.get("locationSource"),
    locationProvider: form.get("locationProvider"),
    locationConfirmation: form.get("locationConfirmation"),
  });
  const errors = [
    ...(expectedRevision === null
      ? ["Reload your application before submitting."]
      : []),
    ...(name.length < 2 || name.length > 80
      ? ["Enter a gym name between 2 and 80 characters."]
      : []),
    ...(description.length < 40 || description.length > 1200
      ? ["Describe your gym in 40 to 1,200 characters."]
      : []),
    ...(!selected.length || selected.length !== disciplines.length
      ? ["Choose one or more valid training categories."]
      : []),
    ...(!phone.valid ? phone.errors : []),
    ...(!location.valid ? location.errors : []),
  ];
  if (
    errors.length ||
    expectedRevision === null ||
    !phone.valid ||
    !location.valid ||
    location.value.kind !== "independent"
  )
    return { errors };
  return {
    input: {
      expectedRevision,
      name,
      description,
      disciplines: selected,
      locationLabel: location.value.label,
      latitude: location.value.latitude,
      longitude: location.value.longitude,
      phoneNumber: phone.value.phoneNumber,
    },
  };
}

export function parsePublicGymCommunity(value: unknown): PublicGymCommunity {
  const item = value as PublicGymCommunity | null;
  if (
    !item ||
    typeof item.id !== "string" ||
    !isCanonicalUuid(item.id) ||
    typeof item.name !== "string" ||
    item.name.length < 2 ||
    item.name.length > 80 ||
    typeof item.description !== "string" ||
    item.description.length < 40 ||
    item.description.length > 1200 ||
    typeof item.locationLabel !== "string" ||
    item.locationLabel.length < 2 ||
    item.locationLabel.length > 240 ||
    !Number.isFinite(item.latitude) ||
    item.latitude < -90 ||
    item.latitude > 90 ||
    !Number.isFinite(item.longitude) ||
    item.longitude < -180 ||
    item.longitude > 180 ||
    !Array.isArray(item.disciplines) ||
    !item.disciplines.length ||
    item.disciplines.length > COACH_DISCIPLINES.length ||
    !item.disciplines.every((discipline) =>
      COACH_DISCIPLINES.includes(discipline),
    )
  )
    throw new Error("Invalid gym profile.");
  const {
    id,
    publicSlug,
    name,
    description,
    locationLabel,
    latitude,
    longitude,
    disciplines,
  } = item;
  return {
    id,
    ...(isGymPublicSlug(publicSlug) ? { publicSlug } : {}),
    name,
    description,
    locationLabel,
    latitude,
    longitude,
    disciplines,
  };
}

export function parseOwnedGymApplication(
  value: unknown,
): OwnedGymApplication | null {
  if (value === null) return null;
  const gym = parsePublicGymCommunity(value);
  const item = value as OwnedGymApplication;
  if (
    !GYM_APPLICATION_STATUSES.includes(item.status) ||
    !Number.isSafeInteger(item.revision) ||
    item.revision < 1 ||
    item.revision > 1000000 ||
    typeof item.published !== "boolean" ||
    (item.published && item.status !== "approved") ||
    typeof item.phoneNumber !== "string" ||
    !/^\+[1-9][0-9]{6,14}$/.test(item.phoneNumber) ||
    (item.decisionReason !== null && typeof item.decisionReason !== "string")
  )
    throw new Error("Invalid gym application.");
  const { status, revision, published, phoneNumber, decisionReason } = item;
  return { ...gym, status, revision, published, phoneNumber, decisionReason };
}
