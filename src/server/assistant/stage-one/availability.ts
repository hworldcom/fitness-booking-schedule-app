import "server-only";
import type { AssistantToolResult } from "@/domain/assistant";
import {
  berlinAvailabilityDate,
  expandAvailabilityRanges,
  isAvailabilityDate,
} from "@/domain/effective-availability";
import { ownedEffectiveAvailabilityRecord } from "@/server/db/coaches/effective-availability-repository";
import {
  type Plan,
  day,
  needs,
  isResult,
  unquotedInstruction,
  assistantAvailabilityFollowupLocation,
  mentioned,
  assistantHoursExact,
  assistantAvailabilityCommandText,
  assistantAvailabilityLocation,
  assistantWeeklyHours,
  weekdays,
  assistantDates,
  assistantAvailabilityScope,
} from "./intent";
import type { PreparationContext } from "./preparation";

export async function prepareAvailability({
  tx,
  coach,
  args,
  request,
  operation,
  intent,
  active,
  plan,
}: PreparationContext): Promise<Plan | AssistantToolResult> {
  const followupLocation = assistantAvailabilityFollowupLocation(
    request,
    args,
    active,
  );
  if (coach.timezone !== "Europe/Berlin")
    return needs(
      "Working-hours changes currently support Europe/Berlin scheduling.",
    );
  const today = berlinAvailabilityDate(new Date()),
    policy = await ownedEffectiveAvailabilityRecord(tx, today, day(today, 6));
  const mode = String(args.mode),
    days = args.weekdays as number[],
    dates = args.dates as string[],
    ranges = args.ranges as {
      startHour: number;
      endHour: number;
      location: string | null;
    }[];
  const requestedDates = assistantAvailabilityScope(request, today);
  if (
    requestedDates &&
    (mode === "weekly" ||
      JSON.stringify([...dates].sort()) !== JSON.stringify(requestedDates))
  )
    return needs(
      `You asked for working hours only on ${requestedDates.join(", ")} (Europe/Berlin). Use a date-specific change for exactly those dates; recurring weekly hours must stay unchanged. Nothing has been changed.`,
      { href: "/coach" },
    );
  const exactTimes = ranges.every((range) =>
    assistantHoursExact(
      intent.direct ? intent.latest : intent.all,
      range.startHour,
      range.endHour,
    ),
  );
  if (ranges.length && !exactTimes)
    return needs(
      "What exact start and end times should I use? Please include am/pm on both times (for example, 6pm–7pm) or use 24-hour times (18:00–19:00). Working hours use whole hours and must end on the same day.",
    );
  const expanded = [];
  for (const range of ranges) {
    const when = [
      mode === "weekly"
        ? days.map((d) => weekdays[d - 1]).join(", ")
        : dates.join(", "),
      `${String(range.startHour).padStart(2, "0")}:00–${String(range.endHour).padStart(2, "0")}:00`,
    ]
      .filter(Boolean)
      .join(" ");
    const target = assistantAvailabilityLocation(
      active,
      followupLocation?.id ?? range.location,
      intent.direct ? intent.latest : intent.all,
      when,
    );
    if (isResult(target)) return target;
    expanded.push({
      startTime: `${String(range.startHour).padStart(2, "0")}:00`,
      endTime: `${String(range.endHour).padStart(2, "0")}:00`,
      locationId: target.id,
      locationUpdatedAt: target.updatedAt,
    });
  }
  let hours;
  try {
    hours = expandAvailabilityRanges(expanded);
  } catch {
    return needs(
      "Choose nonoverlapping whole-hour ranges that end after they start, without overnight hours.",
    );
  }
  const exactHours = ranges.every(
    (r) =>
      assistantHoursExact(intent.latest, r.startHour, r.endHour) &&
      (r.location === null || mentioned(intent.latest, r.location)),
  );
  if (mode === "weekly") {
    if (
      !ranges.length &&
      !/\b(?:clear|remove|off|unavailable|no hours)\b/i.test(
        intent.direct ? intent.latest : intent.all,
      )
    )
      return needs(
        "Provide complete hour ranges, or explicitly ask to clear the selected weekdays.",
      );
    if (
      !days.length ||
      dates.length ||
      new Set(days).size !== days.length ||
      !days.every((d) =>
        new RegExp(`\\b${weekdays[d - 1]}s?\\b`, "i").test(intent.all),
      )
    )
      return needs(
        "Specify the weekdays and complete hours to replace; other weekdays will stay unchanged.",
      );
    const commandText = assistantAvailabilityCommandText(request);
    const knownAction = /\b(?:add|extend)\b/i.test(
      unquotedInstruction(commandText),
    )
      ? "add"
      : commandText
        ? "replace"
        : null;
    const requestedAction = args.weeklyAction;
    if (
      knownAction &&
      requestedAction !== null &&
      requestedAction !== knownAction
    )
      return needs(
        `Your request says to ${knownAction} working hours. Should I ${knownAction} these hours, or did you mean to ${requestedAction}? Nothing has been changed.`,
      );
    if (!knownAction && requestedAction === null)
      return needs(
        "Should I add these hours alongside your existing hours, or replace the selected weekdays’ hours? Reply with add or replace; nothing has been changed.",
      );
    const add = (knownAction ?? requestedAction) === "add";
    const weeklyHours = assistantWeeklyHours(
      policy.weeklyHours,
      days,
      hours,
      add,
    );
    if (isResult(weeklyHours)) return weeklyHours;
    const command = {
      operationId: operation,
      expectedRevision: policy.revision,
      kind: "weekly",
      hours: weeklyHours,
    };
    const exactDays = days.every((d) =>
      new RegExp(`\\b${weekdays[d - 1]}s?\\b`, "i").test(intent.latest),
    );
    return plan(
      command,
      `${add ? "Add" : "Replace"} ${days.map((d) => weekdays[d - 1]).join(", ")} working hours ${add ? "at" : "with"} ${expanded.length ? expanded.map((r) => `${r.startTime}–${r.endTime} at ${active.find((location) => location.id === r.locationId)!.publicName}`).join("; ") : "no hours"} (Europe/Berlin). ${add ? "Existing working hours, other weekdays and confirmed sessions stay unchanged." : "Other weekdays and confirmed sessions stay unchanged."}`,
      days.length > 1 ||
        !exactDays ||
        !exactHours ||
        /\b(?:today|tomorrow|next|this)\b|\b\d{4}-\d{2}-\d{2}\b/i.test(
          intent.latest,
        ),
    );
  }
  if (args.weeklyAction !== null)
    return needs(
      "Weekly add/replace applies only to recurring hours. Keep it empty for days off and date-specific changes.",
    );
  if (
    days.length ||
    !dates.length ||
    new Set(dates).size !== dates.length ||
    dates.some((d) => !isAvailabilityDate(d) || d < today || d > day(today, 30))
  )
    return needs(
      "Choose up to 31 distinct dates from today through the next 30 days in Berlin.",
    );
  if ((mode === "custom") !== !!ranges.length)
    return needs(
      "Custom dates need complete whole-hour ranges; days off and restoring weekly hours use no ranges.",
    );
  const resolved = assistantDates(intent.latest, today),
    exact =
      resolved !== null &&
      JSON.stringify([...dates].sort()) === JSON.stringify(resolved);
  const exactMode =
    mode === "unavailable"
      ? /\b(?:off|unavailable)\b/i.test(intent.latest)
      : mode === "restore"
        ? /\b(?:restore|weekly)\b/i.test(intent.latest)
        : exactHours;
  return plan(
    {
      operationId: operation,
      expectedRevision: policy.revision,
      kind: "dates",
      dates: dates.map((date) => ({
        date,
        mode: mode === "restore" ? "weekly" : mode,
        hours,
      })),
    },
    `${mode === "unavailable" ? "Mark unavailable only on" : mode === "restore" ? "Restore current weekly hours only on" : "Replace date hours only on"} ${[...dates].sort().join(", ")}${mode === "custom" ? " with " + expanded.map((r) => `${r.startTime}–${r.endTime} at ${active.find((location) => location.id === r.locationId)!.publicName}`).join("; ") : ""} (Europe/Berlin). Recurring weekly hours, other dates and confirmed sessions stay unchanged.`,
    dates.length > 1 || !exact || !exactMode,
  );
}
