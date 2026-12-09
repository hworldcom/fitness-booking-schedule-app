import { assistantRecord, type AssistantToolResult } from "@/domain/assistant";
import type { ChatItem } from "./client/chat-controller";
import { spokenDate, spokenEnglish } from "./spoken-english";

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
const prose = (value: unknown) => spokenEnglish(human(value));
const list = (values: string[]) =>
  new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" }).format(
    values,
  );
function availability(row: Record<string, unknown>) {
  if (
    !Array.isArray(row.hours) ||
    (typeof row.weekday !== "string" && typeof row.date !== "string")
  )
    return null;
  const day =
    typeof row.weekday === "string"
      ? human(row.weekday)
      : spokenDate(human(row.date));
  if (row.mode === "unavailable") return `On ${day}, you have a day off.`;
  const ranges = row.hours.flatMap((range) => {
    if (!assistantRecord(range) || !Array.isArray(range.hours)) return [];
    const hours = range.hours.map(prose).filter(Boolean);
    return hours.length
      ? [
          `${list(hours.map((time) => `from ${time}`))}${range.location ? ` at ${human(range.location)}` : ""}`,
        ]
      : [];
  });
  if (row.mode === "weekly")
    return `On ${day}, you follow your recurring weekly hours.${ranges.length ? ` You're available ${list(ranges)}.` : ""}`;
  return ranges.length
    ? `On ${day}, you're available ${list(ranges)}.`
    : `On ${day}, you have no working hours set.`;
}
const spokenTitles = {
  ready: "Here's what I found.",
  committed: "Your change is saved.",
  "needs-input": "I need a little more detail.",
  rejected: "That change was not applied.",
  conflict: "The information has changed. Please review it before continuing.",
  unknown: "The outcome is not yet verified.",
  unavailable: "I couldn't verify that information.",
  denied: "You don't have permission for that.",
};

// Speak application result/status fields, never a save claim inferred from
// model prose. Read rows omit private/raw IDs and selected-choice proofs.
export function spokenAssistantReply(
  item: Pick<ChatItem, "role" | "text" | "results">,
  options: { concise?: boolean } = {},
) {
  if (item.role !== "assistant") return "";
  const parts: string[] = [];
  // Never let an earlier long read hide a later uncertain or pending change.
  if (item.results.some((result) => result.state === "unknown"))
    parts.push(
      "A submitted change may have completed. Verify its outcome before requesting it again.",
    );
  if (
    item.results.some(
      (result) => result.state === "needs-input" && result.operationId,
    )
  )
    parts.push("Review the change in chat and choose Apply to save.");
  for (const result of item.results.slice(0, 8)) {
    const data = assistantRecord(result.data) ? result.data : null;
    const hoursRead =
      result.state === "ready" &&
      Array.isArray(data?.items) &&
      data.items.some((row) => assistantRecord(row) && availability(row));
    parts.push(
      hoursRead
        ? "Here are your working hours."
        : result.state === "needs-input" && result.operationId
          ? "Let's review this change."
          : spokenTitles[result.state],
    );
    if (data) {
      const message = prose(data.message),
        summary = prose(data.summary);
      const key = (text: string) =>
        text.toLowerCase().replace(/[.!?\s]+$/g, "");
      parts.push(
        summary,
        key(message) !== key(summary) &&
          !(hoursRead && data.message === "Current recurring weekly hours.")
          ? message
          : "",
      );
      if (
        typeof data.timezone === "string" &&
        !`${summary} ${message}`.includes(prose(data.timezone))
      )
        parts.push(`All times use ${prose(data.timezone)}.`);
      if (assistantRecord(data.athlete))
        parts.push(human(data.athlete.name), human(data.athlete.email));
      if (assistantRecord(data.invitation))
        parts.push(`Invitation status: ${human(data.invitation.status)}`);
      if (Array.isArray(data.items))
        for (const row of data.items.slice(0, options.concise ? 3 : 10)) {
          if (!assistantRecord(row)) continue;
          const spokenHours =
            result.state === "ready" ? availability(row) : null;
          if (spokenHours) {
            parts.push(spokenHours);
            continue;
          }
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
                  `${human(range.location)}: ${range.hours.map(prose).filter(Boolean).join(", ")}`,
                );
          }
        }
      if (Array.isArray(data.choices))
        data.choices
          .slice(0, options.concise ? 3 : 10)
          .forEach((row, index) => {
            if (assistantRecord(row))
              parts.push(`Option ${index + 1}: ${prose(row.label)}`);
          });
      if (
        options.concise &&
        ((Array.isArray(data.items) && data.items.length > 3) ||
          (Array.isArray(data.choices) && data.choices.length > 3))
      )
        parts.push("More details are shown in chat.");
    }
  }
  if (item.results.length > 8) parts.push("More results are shown in chat.");
  if (!parts.length && item.text.trim()) {
    if (
      /\b(?:saved|applied|updated|created|deleted|removed|sent|invited)\b/i.test(
        item.text,
      )
    )
      return "No saved app change has been verified. Review the written reply in chat.";
    parts.push(prose(item.text));
  }
  let text = "";
  for (const part of parts.filter(Boolean)) {
    const sentence = /[.!?]$/.test(part) ? part : `${part}.`;
    if (text.length + sentence.length + 1 > (options.concise ? 720 : 1980))
      return `${text || "The reply is ready."} More details are shown in chat.`.trim();
    text += `${text ? " " : ""}${sentence}`;
  }
  return text;
}
