import { isCanonicalUuid } from "./coach-bookings";
import {
  gymApplicationRevision,
  gymCommunityPath,
  type PublicGymCommunity,
} from "./gym-community";
import { parsePublicCoachStartingRate } from "./coach-starting-rate";
import { validCalendarDate } from "./group-recurrence";

export const GYM_WORKSPACE_PATH = "/gym-workspace";
export const GYM_INVITATION_PREFIX = "/gym-team/invitations/";
export const GYM_TIME_ZONE = "Europe/Berlin";
export const DEFAULT_GYM_CLASS_CAPACITY = 12;
export const GYM_VIEWS = [
  "activities",
  "appointments",
  "marketing",
  "team",
  "community",
  "settings",
] as const;
export type GymView = (typeof GYM_VIEWS)[number];

export function gymWorkspacePath(view: GymView, gymId?: string) {
  const search = new URLSearchParams({ view });
  if (gymId) search.set("gymId", gymId);
  return `${GYM_WORKSPACE_PATH}?${search}`;
}

export function assignedGymWorkspacePath(gymId: string) {
  return `${GYM_WORKSPACE_PATH}/${gymId}/assigned-classes`;
}

export function gymAppointmentPath(
  gymId: string,
  appointmentId: string,
  memberId?: string,
  selectedDate?: string | string[],
) {
  const appointment = `${gymCommunityPath(gymId)}/appointments/${appointmentId}`;
  const path = memberId ? `${appointment}/${memberId}` : appointment;
  return typeof selectedDate === "string" && validCalendarDate(selectedDate)
    ? `${path}?date=${selectedDate}`
    : path;
}

export function gymClassPath(gymId: string, classId: string) {
  return `${gymCommunityPath(gymId)}/classes/${classId}`;
}

export type GymSelection = Readonly<{ memberId: string; typeId: string }>;
export type GymOffer = GymSelection &
  Readonly<{
    coachName: string;
    coachSlug: string;
    typeName: string;
    durationMinutes: number;
    locationId: string;
    startingRate: unknown;
  }>;
export type GymTeamMember = Readonly<{
  id: string;
  name: string;
  revision: number;
  status: "name-only" | "invited" | "linked";
  invitationId: string | null;
}>;
export type GymClass = Readonly<{
  id: string;
  name: string;
  instructor: string;
  startsAt: string;
  durationMinutes: number;
  amountCents: number;
  capacity?: number;
  spotsLeft?: number;
  cancelledAt?: string | null;
  kind?: "class" | "event";
  description?: string;
}>;
export type CoachGymClass = Readonly<{
  id: string;
  name: string;
  startsAt: string;
  amountCents: number;
  gymId: string;
  gymName: string;
}>;
export type PublicGymInstructor = Readonly<{
  slug: string;
  displayName: string;
  portraitUrl: string | null;
}>;
export type PublicGymClass = GymClass &
  Readonly<{ coach?: PublicGymInstructor }>;
export type OwnedGymClass = GymClass &
  Readonly<{
    instructorId: string;
    published: boolean;
    revision: number;
  }>;
export type GymAppointment = Readonly<{
  id: string;
  name: string;
  description: string;
}>;
export type OwnedGymAppointment = GymAppointment &
  Readonly<{
    published: boolean;
    revision: number;
    selections: readonly GymSelection[];
  }>;
export type GymAppointmentWindow = Readonly<{
  startMinute: number;
  endMinute: number;
}>;
export type GymAppointmentWeekWindow = GymAppointmentWindow &
  Readonly<{ weekday: number }>;
export type GymAppointmentOverride = Readonly<{
  date: string;
  windows: readonly GymAppointmentWindow[];
}>;
export type GymAppointmentSchedule = Readonly<{
  weeklyWindows: readonly GymAppointmentWeekWindow[];
  dateOverrides: readonly GymAppointmentOverride[];
}>;
export type ManagedGymAppointment = GymAppointment &
  GymAppointmentSchedule &
  Readonly<{
    memberId: string;
    coachName: string;
    assignmentActive: boolean;
    durationMinutes: number;
    amountCents: number;
    published: boolean;
    revision: number;
  }>;
export const GYM_APPOINTMENT_DURATIONS = Array.from(
  { length: 12 },
  (_, i) => (i + 1) * 15,
);
export type PublicGymActivities = Readonly<{
  classes: readonly PublicGymClass[];
  events?: readonly GymClass[];
  appointments: readonly (GymAppointment & { offers: readonly GymOffer[] })[];
}>;
export type GymWorkspace = PublicGymCommunity &
  Readonly<{
    published: boolean;
    venueEnabled: boolean;
    team: readonly GymTeamMember[];
    classes: readonly OwnedGymClass[];
    eligibleOffers: readonly GymOffer[];
    appointments: readonly OwnedGymAppointment[];
    managedAppointments?: readonly ManagedGymAppointment[];
  }>;
export type GymInvitation = Readonly<{
  gymId: string;
  gymName: string;
  memberName: string;
  accepted: boolean;
}>;

export type GymClassReservationStatus =
  "reserved" | "cancelled" | "gym-cancelled";

export type GymClassBooking = GymClass &
  Readonly<{
    gymId: string;
    gymName: string;
    location: string;
    revision: number;
    spotsLeft: number;
    isPublic: boolean;
    canReserve: boolean;
    canCancel: boolean;
    reservation: { id: string; status: GymClassReservationStatus } | null;
  }>;

export type GymClassHistory = Readonly<{
  items: readonly (GymClass & {
    gymId: string;
    gymName: string;
    reservationId: string;
    status: GymClassReservationStatus;
  })[];
  next: string | null;
}>;

export function gymReservationLabel(
  status: GymClassReservationStatus,
  kind?: GymClass["kind"],
) {
  switch (status) {
    case "reserved":
      return "Spot confirmed";
    case "cancelled":
      return "You cancelled your spot";
    case "gym-cancelled":
      return kind === "event"
        ? "Event cancelled by the gym"
        : "Class cancelled by the gym";
  }
}

export const gymStartingRate = (offer: GymOffer) =>
  parsePublicCoachStartingRate(offer.startingRate);

export type GymCommand =
  | { action: "venue" }
  | { action: "add-team"; id: string; name: string }
  | { action: "invite"; id: string; revision: number; email: string }
  | {
      action: "clear-link" | "hide-appointment" | "cancel-class";
      id: string;
      revision: number;
    }
  | {
      action: "class";
      id: string;
      revision: number;
      name: string;
      instructorId: string;
      localStart: string;
      durationMinutes: number;
      amountCents: number;
      capacity: number;
      published: boolean;
      kind?: "class" | "event";
      description?: string;
    }
  | {
      action: "appointment";
      id: string;
      revision: number;
      name: string;
      description: string;
      published: boolean;
      selections: readonly GymSelection[];
    }
  | ({
      action: "managed-appointment-draft";
      id: string;
      revision: number;
      name: string;
      description: string;
      memberId: string;
      durationMinutes: number;
      amountCents: number;
    } & GymAppointmentSchedule);

export function gymSelectionKey(offer: GymSelection) {
  return `${offer.memberId}:${offer.typeId}`;
}

function formValue(form: FormData, key: string) {
  const values = form.getAll(key);
  return values.length === 1 && typeof values[0] === "string"
    ? values[0].trim()
    : "";
}

function gymAmountCents(value: string) {
  if (!/^\d{1,5}(?:[.,]\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(/[.,]/);
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents <= 1_000_000 ? cents : null;
}

function readSelections(values: readonly FormDataEntryValue[]) {
  if (values.length < 1 || values.length > 12) return null;
  const selections: GymSelection[] = [];
  for (const value of values) {
    if (typeof value !== "string") return null;
    const [memberId, typeId, extra] = value.split(":");
    if (
      extra !== undefined ||
      !isCanonicalUuid(memberId) ||
      !isCanonicalUuid(typeId) ||
      selections.some((selection) => selection.memberId === memberId)
    )
      return null;
    selections.push({ memberId, typeId });
  }
  return selections.sort((left, right) =>
    left.memberId.localeCompare(right.memberId),
  );
}

export function readGymCommand(
  form: FormData,
): { command: GymCommand } | { error: string } {
  const action = formValue(form, "operation");
  if (action === "venue") return { command: { action } };

  const id = formValue(form, "id");
  if (!isCanonicalUuid(id))
    return { error: "Reload this page before trying again." };

  const name = formValue(form, "name");
  const validName =
    name.length >= 2 && name.length <= 80 && !/[\x00-\x1f\x7f]/u.test(name);
  if (action === "add-team")
    return validName
      ? { command: { action, id, name } }
      : { error: "Enter a coach name between 2 and 80 characters." };

  const revision = gymApplicationRevision(formValue(form, "revision"));
  if (revision === null)
    return { error: "Reload this page before trying again." };

  if (action === "invite") {
    const email = formValue(form, "email").toLowerCase();
    return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email)
      ? { command: { action, id, revision, email } }
      : { error: "Enter the email address the coach will use to sign in." };
  }
  if (
    action === "clear-link" ||
    action === "hide-appointment" ||
    action === "cancel-class"
  )
    return { command: { action, id, revision } };

  if (action === "managed-appointment-draft") {
    const description = formValue(form, "description");
    const memberId = formValue(form, "memberId");
    const durationMinutes = Number(formValue(form, "durationMinutes"));
    const amountCents = gymAmountCents(formValue(form, "rate"));
    if (!validName || description.length > 1000)
      return { error: "Enter an appointment name and review its description." };
    if (!isCanonicalUuid(memberId))
      return { error: "Choose a linked coach from your gym." };
    if (
      !GYM_APPOINTMENT_DURATIONS.includes(durationMinutes) ||
      amountCents === null
    )
      return { error: "Choose a duration and enter a rate in euros." };
    const schedule = formValue(form, "availability");
    try {
      if (schedule.length <= 130000) {
        const parsed = JSON.parse(
          schedule,
        ) as Partial<GymAppointmentSchedule> | null;
        if (
          Array.isArray(parsed?.weeklyWindows) &&
          Array.isArray(parsed?.dateOverrides)
        ) {
          return {
            command: {
              action,
              id,
              revision,
              name,
              description,
              memberId,
              durationMinutes,
              amountCents,
              weeklyWindows: parsed.weeklyWindows,
              dateOverrides: parsed.dateOverrides,
            },
          };
        }
      }
    } catch {}
    return { error: "Review your appointment schedule and date overrides." };
  }

  if (!validName) return { error: "Enter a name between 2 and 80 characters." };
  const publish = formValue(form, "published");
  if (publish !== "true" && publish !== "false")
    return { error: "Choose whether to publish." };
  const published = publish === "true";

  if (action === "appointment") {
    const description = formValue(form, "description");
    if (description.length > 1000)
      return { error: "Keep the description to 1,000 characters." };
    const selections = readSelections(form.getAll("selection"));
    return selections
      ? {
          command: {
            action,
            id,
            revision,
            name,
            description,
            published,
            selections,
          },
        }
      : {
          error: "Choose at least one eligible coach and one offer per coach.",
        };
  }
  if (action === "class") {
    const rawKind = form.getAll("kind");
    const kind = formValue(form, "kind");
    const description = formValue(form, "description");
    if (rawKind.length && kind !== "class" && kind !== "event")
      return { error: "Choose Class or Event." };
    if (form.getAll("description").length > 1 || description.length > 2000)
      return { error: "Keep the description to 2,000 characters." };
    if (kind !== "event" && description)
      return { error: "Choose Event to add a description." };
    const instructorId = formValue(form, "instructorId");
    const localStart = formValue(form, "localStart");
    const duration = formValue(form, "durationMinutes");
    const durationMinutes = Number(duration);
    const rawCapacity = formValue(form, "capacity");
    const capacity = Number(rawCapacity);
    const amountCents = gymAmountCents(formValue(form, "price"));
    if (!isCanonicalUuid(instructorId))
      return { error: "Choose an instructor from your Team." };
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(localStart))
      return { error: "Enter the start date and time in Berlin." };
    if (
      !/^\d{2,3}$/.test(duration) ||
      durationMinutes < 15 ||
      durationMinutes > 180
    )
      return { error: "Enter a duration between 15 and 180 minutes." };
    if (amountCents === null)
      return { error: "Enter a valid EUR price, or 0 for free." };
    if (!/^\d{1,3}$/.test(rawCapacity) || capacity < 1 || capacity > 100)
      return { error: "Choose a capacity between 1 and 100 spots." };
    return {
      command: {
        action,
        id,
        revision,
        name,
        instructorId,
        localStart,
        durationMinutes,
        amountCents,
        capacity,
        published,
        ...(kind === "event" ? { kind, description } : {}),
      },
    };
  }
  return { error: "Choose a gym workspace action." };
}

export function gymMoney(amountCents: number) {
  return new Intl.NumberFormat("en-DE", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: amountCents % 100 ? 2 : 0,
  }).format(amountCents / 100);
}

const gymBookingPathPattern =
  /^\/gyms\/[0-9a-f-]{36}\/(?:classes\/[0-9a-f-]{36}|appointments\/[0-9a-f-]{36}(?:\/[0-9a-f-]{36})?)$/u;
export function isGymBookingPath(path: string) {
  return gymBookingPathPattern.test(path);
}
