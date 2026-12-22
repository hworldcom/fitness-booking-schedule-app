import { assistantKeys, assistantRecord, assistantUuid } from "./assistant";
import { bookingSiteDescriptionNotesLimit } from "./booking-site-description";

export const sessionDescriptionTones = [
  "casual",
  "funny",
  "bold",
  "creative",
  "witty",
] as const;
const acceptedSessionDescriptionTones = [
  ...sessionDescriptionTones,
  "friendly",
  "energetic",
  "professional",
  "playful",
] as const;
export const sessionDescriptionLengths = [
  "brief",
  "standard",
  "detailed",
] as const;

export type SessionDescriptionFormat = "group" | "private";
export type SessionDescriptionInput = Readonly<{
  requestId: string;
  format: SessionDescriptionFormat;
  name: string;
  description: string;
  notes: string;
  tone: (typeof acceptedSessionDescriptionTones)[number];
  length: (typeof sessionDescriptionLengths)[number];
}>;

export function sessionDescriptionLimit(format: SessionDescriptionFormat) {
  return format === "private" ? 1000 : 2000;
}

export function parseSessionDescriptionInput(
  value: unknown,
): SessionDescriptionInput | null {
  if (
    !assistantRecord(value) ||
    !assistantKeys(value, [
      "requestId",
      "format",
      "name",
      "description",
      "notes",
      "tone",
      "length",
    ])
  )
    return null;
  const { requestId, format, name, description, notes, tone, length } = value;
  const selectedTone = acceptedSessionDescriptionTones.find(
    (option) => option === tone,
  );
  const selectedLength = sessionDescriptionLengths.find(
    (option) => option === length,
  );
  if (
    !assistantUuid(requestId) ||
    (format !== "group" && format !== "private") ||
    typeof name !== "string" ||
    name.length > (format === "group" ? 120 : 80) ||
    typeof description !== "string" ||
    description.length > sessionDescriptionLimit(format) ||
    typeof notes !== "string" ||
    notes.length > bookingSiteDescriptionNotesLimit ||
    !selectedTone ||
    !selectedLength ||
    (!name.trim() && !description.trim() && !notes.trim())
  )
    return null;
  return {
    requestId,
    format,
    name: name.trim(),
    description: description.trim(),
    notes: notes.trim(),
    tone: selectedTone,
    length: selectedLength,
  };
}
