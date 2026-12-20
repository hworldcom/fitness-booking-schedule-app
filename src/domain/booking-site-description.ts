import { assistantKeys, assistantRecord, assistantUuid } from "./assistant";

export const bookingSiteDescriptionLimit = 1200;
export const bookingSiteDescriptionNotesLimit = 600;

export type BookingSiteDescriptionInput = Readonly<{
  requestId: string;
  name: string;
  description: string;
  notes: string;
}>;

export type BookingSiteDescriptionResult =
  | { status: "ready"; description: string }
  | { status: BookingSiteDescriptionError };

export type BookingSiteDescriptionError =
  | "invalid"
  | "denied"
  | "budget"
  | "limit"
  | "conflict"
  | "disabled"
  | "unavailable";

export function parseBookingSiteDescriptionInput(
  value: unknown,
): BookingSiteDescriptionInput | null {
  if (
    !assistantRecord(value) ||
    !assistantKeys(value, ["requestId", "name", "description", "notes"])
  )
    return null;
  const { requestId, name, description, notes } = value;
  if (
    !assistantUuid(requestId) ||
    typeof name !== "string" ||
    name.length > 80 ||
    typeof description !== "string" ||
    description.length > bookingSiteDescriptionLimit ||
    typeof notes !== "string" ||
    notes.length > bookingSiteDescriptionNotesLimit ||
    (!description.trim() && !notes.trim())
  )
    return null;
  return {
    requestId,
    name: name.trim(),
    description: description.trim(),
    notes: notes.trim(),
  };
}
