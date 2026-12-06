import { assistantRecord, type AssistantToolResult } from "@/domain/assistant";
import type { ChatItem } from "./client/chat-controller";

export function assistantResultTitle(result: AssistantToolResult) {
  return result.state === "needs-input" && result.operationId
    ? "Review this change"
    : {
        committed: "Saved",
        ready: "Current information",
        "needs-input": "More detail needed",
        rejected: "Not applied",
        conflict: "Review needed",
        unknown: "Outcome not yet verified",
        unavailable: "Could not verify",
        denied: "Not permitted",
      }[result.state];
}
const human = (value: unknown) =>
  typeof value === "string"
    ? value
        .slice(0, 2048)
        .replace(
          /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
          "record",
        )
        .replace(/[A-Za-z0-9_-]{80,}\.[A-Za-z0-9_-]{43}/g, "address selection")
        .replace(/https?:\/\/\S+/g, "link in chat")
        .replace(/[*#`]/g, "")
        .trim()
    : "";

// Speak application result/status fields, never a save claim inferred from
// model prose. Read rows omit private/raw IDs and selected-choice proofs.
export function spokenAssistantReply(
  item: Pick<ChatItem, "role" | "text" | "results">,
) {
  if (item.role !== "assistant") return "";
  const parts: string[] = [];
  for (const result of item.results.slice(0, 8)) {
    parts.push(assistantResultTitle(result));
    const data = assistantRecord(result.data) ? result.data : null;
    if (data) {
      const message = human(data.message),
        summary = human(data.summary);
      parts.push(summary, message !== summary ? message : "");
      if (typeof data.timezone === "string") parts.push(human(data.timezone));
      if (assistantRecord(data.athlete))
        parts.push(human(data.athlete.name), human(data.athlete.email));
      if (assistantRecord(data.invitation))
        parts.push(`Invitation status: ${human(data.invitation.status)}`);
      if (Array.isArray(data.items))
        for (const row of data.items.slice(0, 10)) {
          if (!assistantRecord(row)) continue;
          parts.push(
            human(row.weekday ?? row.date ?? row.name),
            human(row.address ?? row.label),
          );
          if (typeof row.durationMinutes === "number")
            parts.push(`${row.durationMinutes} minutes, ${human(row.format)}`);
          if (typeof row.defaultLocation === "string")
            parts.push(`Default location: ${human(row.defaultLocation)}`);
          if (typeof row.bookable === "boolean")
            parts.push(row.bookable ? "Bookings enabled" : "Bookings disabled");
          if (row.archived === true) parts.push("Archived");
          if (row.primary === true) parts.push("Primary location");
          if (row.status === "inactive") parts.push("Inactive");
          if (typeof row.email === "string") parts.push(human(row.email));
          if (row.mode === "weekly")
            parts.push("Follows recurring weekly hours");
          if (row.mode === "unavailable") parts.push("Day off");
          if (Array.isArray(row.hours)) {
            if (
              !row.hours.length &&
              row.mode !== "weekly" &&
              row.mode !== "unavailable"
            )
              parts.push("No working hours");
            for (const range of row.hours)
              if (assistantRecord(range) && Array.isArray(range.hours))
                parts.push(
                  `${human(range.location)}: ${range.hours.map(human).filter(Boolean).join(", ")}`,
                );
          }
        }
      if (Array.isArray(data.choices))
        data.choices.slice(0, 10).forEach((row, index) => {
          if (assistantRecord(row))
            parts.push(`Option ${index + 1}: ${human(row.label)}`);
        });
    }
    if (result.state === "unknown")
      parts.push(
        "A submitted change may have completed. Verify its outcome before requesting it again.",
      );
    if (result.state === "needs-input" && result.operationId)
      parts.push("Review the change in chat and choose Apply to save.");
  }
  if (!parts.length && item.text.trim()) {
    if (
      /\b(?:saved|applied|updated|created|deleted|removed|sent|invited)\b/i.test(
        item.text,
      )
    )
      return "No saved app change has been verified. Review the written reply in chat.";
    parts.push("Assistant reply", human(item.text));
  }
  const text = parts.filter(Boolean).join(". ");
  return text.length > 2048
    ? text.slice(0, 1980) + ". More details are shown in chat."
    : text;
}
