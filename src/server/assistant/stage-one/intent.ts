import "server-only";
import {
  assistantJson,
  assistantRecord,
  type AssistantJson,
  type AssistantRequest,
  type AssistantToolResult,
} from "@/domain/assistant";
import {
  collapseAvailabilityHours,
  isAvailabilityDate,
  type AvailabilityHour,
} from "@/domain/effective-availability";
import type {
  CoachProjection,
  CoachAvailabilityRuleInput,
} from "@/domain/coaches";
import { AssistantError } from "../contracts";
import type { SessionType } from "@/domain/session-types";

export type Args = Record<string, AssistantJson>;
export type Family =
  | "availability"
  | "session-types"
  | "locations"
  | "external-athletes"
  | "invitations";
export type Plan = {
  family: Family;
  command: Args;
  summary: string;
  review: boolean;
  mapPoint?: { latitude: number; longitude: number };
};
export const day = (date: string, offset: number) =>
  new Date(Date.parse(date + "T12:00:00Z") + offset * 86400000)
    .toISOString()
    .slice(0, 10);
export const needs = (
  message: string,
  extra: Args = {},
): AssistantToolResult => ({
  state: "needs-input",
  data: { message, ...extra },
});
export const data = (value: unknown): AssistantJson => {
  if (!assistantJson(value)) throw new AssistantError("unavailable");
  return value;
};
export const same = (a: string, b: string) =>
  a.trim().toLocaleLowerCase("en") === b.trim().toLocaleLowerCase("en");
export function resolve<T extends { id: string }>(
  items: readonly T[],
  target: AssistantJson,
  label: (row: T) => string,
  email?: AssistantJson,
): T | AssistantToolResult {
  if (typeof target !== "string")
    return needs("Choose the exact record to change.");
  const matches = items
    .filter((row) => same(row.id, target) || same(label(row), target))
    .filter(
      (row) =>
        email === undefined ||
        email === null ||
        ("email" in row && same(String(row.email), String(email))),
    );
  if (matches.length === 1) return matches[0];
  return needs(
    matches.length
      ? "Several records match. Choose the exact record before continuing."
      : "That record was not found in your current coach workspace.",
    matches.length
      ? {
          choices: matches.slice(0, 10).map((row) => ({
            id: row.id,
            label: label(row),
            ...("email" in row
              ? {
                  detail:
                    String(row.email ?? "No email") +
                    ("createdAt" in row
                      ? " · added " + String(row.createdAt).slice(0, 10)
                      : ""),
                }
              : "location" in row && assistantRecord(row.location)
                ? { detail: String(row.location.label) }
                : "durationMinutes" in row && "format" in row
                  ? { detail: `${row.format} · ${row.durationMinutes} minutes` }
                  : {}),
          })),
        }
      : {},
  );
}
export const isResult = (value: unknown): value is AssistantToolResult =>
  assistantRecord(value) && typeof value.state === "string";
const conversationText = (text: string) => text.replaceAll("’", "'");
export const unquotedInstruction = (text: string) =>
  conversationText(text).replace(/"[^"\n]*"|“[^”\n]*”/g, "");
const familyTopics: Record<Family, RegExp> = {
  availability:
    /hours|availability|off|unavailable|monday|tuesday|wednesday|thursday|friday|saturday|sunday/i,
  "session-types": /session|offering|class|private|group/i,
  locations: /location|venue|studio|gym|place/i,
  "external-athletes": /external|athlete|client|contact/i,
  invitations: /invit|resend|revoke/i,
};
export function assistantIntent(request: AssistantRequest, family: Family) {
  const user = request.messages
      .filter((m) => m.role === "user")
      .map((m) => m.text),
    latest = user.at(-1) ?? "",
    all = user.join("\n");
  const directive = (text: string) => {
    const normalized = conversationText(text).replace(
      /^\s*let(?:'?s|\s+us)\s+/i,
      "",
    );
    return (
      /^\s*(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:add|create|set|make|change|update|rename|edit|remove|deactivate|archive|restore|resend|send|revoke|invite|apply|take|clear|enable|disable)\b|^\s*i\s+(?:am|'m|will be)\s+(?:off|unavailable)\b/i.test(
        normalized,
      ) ||
      (family === "availability" &&
        /^\s*(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:extend|replace)\b/i.test(
          normalized,
        ))
    );
  };
  const hypothetical =
    /\b(?:don't|do not|not yet|never|draft|what if|would happen|thinking|maybe|consider|preview only|never mind|nevermind|forget it|forget that|cancel that|not now|leave it unchanged|leave it as is)\b/i;
  const question =
    /^\s*(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:what|why|how|when|where|is|are|does|should|show|list|tell|explain|can i|could i|would i|may i|do you|help me understand)\b|\b(?:want|like|need)\s+to\s+(?:know|understand|learn)\b|\b(?:just|only)\s+asking\b/i;
  const compound =
    /\b(?:and then|then|also|and\s+(?:add|create|set|make|change|edit|rename|update|remove|deactivate|invite|resend|send|revoke|archive|restore|clear|enable|disable))\b/i;
  const pureQuote = /^\s*(?:"[^"\n]*"|'[^'\n]*'|“[^”\n]*”)\s*[.!?]?\s*$/;
  const blocked = (text: string) =>
    hypothetical.test(unquotedInstruction(text)) ||
    question.test(unquotedInstruction(text)) ||
    compound.test(unquotedInstruction(text)) ||
    pureQuote.test(text);
  return {
    all,
    latest,
    hasCommand: user.some(
      (t) => directive(t) && familyTopics[family].test(t) && !blocked(t),
    ),
    blocked: blocked(latest),
    directive: directive(latest) && !blocked(latest),
    direct:
      directive(latest) &&
      familyTopics[family].test(latest) &&
      !blocked(latest),
  };
}
// Conversational meaning is interpreted by the model. This only checks that a
// review proposal relates to the current user message; it never permits auto-apply.
export function assistantConversationalEvidence(
  request: AssistantRequest,
  family: Family,
  args: Args,
) {
  const intent = assistantIntent(request, family),
    text = unquotedInstruction(intent.latest).trim();
  if (
    intent.blocked ||
    !text ||
    /^(?:yes|yeah|yep|ok(?:ay)?|sure|thanks|thank you|great|sounds good|go ahead|please do|no)[.!?\s]*$/i.test(
      text,
    )
  )
    return false;
  if (familyTopics[family].test(text)) return true;
  if (
    intent.directive &&
    request.messages
      .slice(0, -1)
      .some(
        (message) =>
          message.role === "user" &&
          familyTopics[family].test(message.text) &&
          !assistantIntent({ ...request, messages: [message] }, family).blocked,
      )
  )
    return true;
  const contains = (value: AssistantJson): boolean =>
    Array.isArray(value)
      ? value.some(contains)
      : assistantRecord(value)
        ? Object.values(value).some(contains)
        : typeof value === "string"
          ? value.length >= 2 && mentioned(text, value)
          : typeof value === "number" && mentioned(text, value);
  return (
    Object.entries(args).some(
      ([key, value]) => key !== "mode" && contains(value),
    ) ||
    (typeof args.durationMinutes === "number" &&
      assistantDurationExact(text, args.durationMinutes))
  );
}
// A reply to the visible venue question may use a human label while the model
// supplies an owned UUID. This is relevance evidence only; preparation still
// checks the actual target, all requested values and an explicit Apply review.
export function assistantAvailabilityFollowupEvidence(
  request: AssistantRequest,
  args: Args,
  locations: readonly Pick<
    CoachProjection["locations"][number],
    "id" | "publicName"
  >[],
) {
  const intent = assistantIntent(request, "availability");
  if (intent.blocked || !Array.isArray(args.ranges) || !args.ranges.length)
    return false;
  const previous = request.messages.slice(0, -1);
  const question =
    previous.filter((message) => message.role === "assistant").at(-1)?.text ??
    "";
  if (!/^Which training location should I use for /im.test(question.trim()))
    return false;
  const users = previous.filter((message) => message.role === "user");
  const latestUser = users.at(-1);
  if (
    !latestUser ||
    assistantIntent({ ...request, messages: users }, "availability").blocked
  )
    return false;
  if (
    !familyTopics.availability.test(latestUser.text) &&
    (["session-types", "external-athletes", "invitations"] as const).some(
      (family) => familyTopics[family].test(latestUser.text),
    )
  )
    return false;
  if (
    assistantIntent({ ...request, messages: users }, "locations").direct &&
    !familyTopics.availability.test(latestUser.text)
  )
    return false;
  const supplied = users.map((message) => message.text).join("\n");
  const suppliedDates =
    Array.isArray(args.dates) &&
    args.dates.length > 0 &&
    args.dates.every(
      (date) => typeof date === "string" && mentioned(supplied, date),
    );
  if (
    (!familyTopics.availability.test(supplied) && !suppliedDates) ||
    !args.ranges.every(
      (range) =>
        assistantRecord(range) &&
        typeof range.startHour === "number" &&
        typeof range.endHour === "number" &&
        assistantHoursExact(supplied, range.startHour, range.endHour),
    )
  )
    return false;
  return locations.some(
    (location) =>
      mentioned(intent.latest, location.id) ||
      mentioned(intent.latest, location.publicName),
  );
}
export function assistantAvailabilityFollowupLocation<
  T extends Pick<CoachProjection["locations"][number], "id" | "publicName">,
>(
  request: AssistantRequest,
  args: Args,
  locations: readonly T[],
): T | undefined {
  if (
    assistantIntent(request, "availability").direct ||
    !Array.isArray(args.ranges) ||
    args.ranges.length !== 1 ||
    !assistantAvailabilityFollowupEvidence(request, args, locations)
  )
    return undefined;
  const latest =
    request.messages.filter((message) => message.role === "user").at(-1)
      ?.text ?? "";
  const matches = locations.filter((location) =>
    assistantTargetExact(
      latest,
      location,
      locations,
      (row) => row.publicName,
      false,
    ),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
export function assistantDurationExact(text: string, duration: number) {
  if (mentioned(text, duration)) return true;
  const normalized = conversationText(text).toLowerCase();
  const words: Record<number, string> = {
    60: "sixty",
    75: "seventy[ -]five",
    90: "ninety",
  };
  if (
    words[duration] &&
    new RegExp(`\\b${words[duration]}\\s*(?:minutes?|mins?)\\b`, "i").test(
      normalized,
    )
  )
    return true;
  for (const match of normalized.matchAll(
    /\b(?:an?|one|1)\s*(?:hour|hr)\b(?:\s+and\s+(?:(?:a\s+)?(half|quarter)|(?:15|fifteen|30|thirty)\s*(?:minutes?|mins?)))?\b(?!\s+and\b)/g,
  )) {
    const value = match[0];
    const minutes = /half|30|thirty/.test(value)
      ? 90
      : /quarter|15|fifteen/.test(value)
        ? 75
        : 60;
    if (minutes === duration) return true;
  }
  return false;
}
export function assistantFamilyGuidance(family: Family): AssistantToolResult {
  const message: Record<Exclude<Family, "session-types">, string> = {
    availability:
      "Which weekday or date, start and end times, and training location should I use? You can reply naturally, for example: I’d like to add Tuesday hours from 6pm to 7pm at Studio. Tell me whether to add hours or replace that day’s hours.",
    locations:
      "Which training location would you like to add or change? Tell me its saved name and the change. A new address needs a confirmed map location; I can help with the remaining details.",
    "external-athletes":
      "Who would you like to add or update? Tell me the athlete’s name and optionally an email, or the saved contact and what should change. Adding a contact does not send an invitation.",
    invitations:
      "Which external athlete’s invitation should I send, resend or revoke? Tell me their saved name. Invitations use the saved email; you can review the proposed recipient and action before applying.",
  };
  return needs(
    family === "session-types"
      ? "Would you like to create or change a session type? Tell me its name, format and duration, or which saved type to edit."
      : message[family],
  );
}
type SessionTypeHelpRow = Pick<
  SessionType,
  "name" | "format" | "durationMinutes" | "archived"
>;
export function assistantSessionTypeHelp(
  types: readonly SessionTypeHelpRow[],
  state: "ready" | "needs-input" = "needs-input",
): AssistantToolResult {
  return {
    state,
    data: {
      message: [
        "Do you want to create a new session type or change an existing one? There is no single default session type setting.",
        "I can create, edit, archive or restore session types. Editable fields are name, private/group format, description, color, duration (60, 75 or 90 minutes), default training location and whether bookings are enabled.",
        types.length
          ? `Your session types include: ${types
              .slice(0, 5)
              .map(
                (t) =>
                  `${t.name} (${t.format}, ${t.durationMinutes} minutes${t.archived ? ", archived" : ""})`,
              )
              .join(
                "; ",
              )}. Starter defaults can only be added to an empty catalog.`
          : 'Your catalog is empty. To add the app’s two starter types, reply: "Add the default session types." You will review them before applying.',
        'For a new type, reply: "Create a 60-minute private session type named Strength." To edit one, tell me its name and what to change, for example: "Change Strength session type duration to 75 minutes." Nothing has been changed.',
      ].join(" "),
      href: "/coach/session-types",
    },
  };
}
export function assistantAmbiguousDefaultSession(text: string) {
  const instruction = text
    .replace(/"[^"\n]*"|“[^”\n]*”/g, "")
    .replace(/\bnamed\s+default\s+session(?:\s+type)?\b/gi, "");
  return /\bdefault\s+session(?:\s+type)?\b(?!\s*types?\b|s\b)/i.test(
    instruction,
  );
}
const literal = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const mentioned = (text: string, value: AssistantJson) =>
  typeof value === "string"
    ? value.length > 0 &&
      new RegExp(
        `(?<![\\p{L}\\p{N}_])${literal(value)}(?![\\p{L}\\p{N}_])`,
        "iu",
      ).test(text)
    : typeof value === "number"
      ? new RegExp(
          `(?<![\\d.+-])${String(value).replaceAll(".", "\\.")}(?!\\d|\\.\\d)`,
        ).test(text)
      : false;
export const named = (
  text: string,
  target: { id: string; name?: string; publicName?: string },
) =>
  mentioned(text, target.id) ||
  mentioned(text, target.name ?? target.publicName ?? "");
export function assistantTargetExact<T extends { id: string }>(
  text: string,
  target: T,
  items: readonly T[],
  label: (row: T) => string,
  beforeTo = true,
) {
  const targetText = text
    .split("\n")
    .map((line) =>
      beforeTo && /\b(?:rename|change|update|edit)\b/i.test(line)
        ? line.split(/\s+(?:to|into)\s+/i)[0]
        : line,
    )
    .join("\n");
  if (mentioned(targetText, target.id)) return true;
  if (!mentioned(targetText, label(target))) return false;
  const duplicate = items.filter((row) => same(label(row), label(target)));
  if (duplicate.length > 1) {
    return (
      "email" in target &&
      typeof target.email === "string" &&
      emailExact(targetText, target.email) &&
      duplicate.filter(
        (row) =>
          "email" in row && same(String(row.email), String(target.email)),
      ).length === 1
    );
  }
  return !items.some(
    (row) =>
      row.id !== target.id &&
      label(row).length > label(target).length &&
      mentioned(label(row), label(target)) &&
      mentioned(targetText, label(row)),
  );
}
export function assistantHourRanges(text: string) {
  const ranges: { startHour: number; endHour: number }[] = [];
  const clock = "(\\d{1,2})(?::00)?\\s*(am|pm)?";
  const boundary = "(?![\\p{L}\\d_:]|\\.\\d)";
  for (const pattern of [
    `(?<![\\p{L}\\d.:])${clock}\\s*(?:[-–—]|\\bto\\b|\\buntil\\b)\\s*${clock}${boundary}`,
    `\\bbetween\\s+${clock}\\s+and\\s+${clock}${boundary}`,
  ]) {
    for (const match of text.matchAll(new RegExp(pattern, "giu"))) {
      const [, rawStart, ampmStart, rawEnd, ampmEnd] = match;
      const convert = (raw: string, period: string | undefined) => {
        const hour = Number(raw);
        if (period)
          return hour >= 1 && hour <= 12
            ? (hour % 12) + (period.toLowerCase() === "pm" ? 12 : 0)
            : null;
        return hour <= 23 ? hour : null;
      };
      // A shared/absent meridiem on a bare 1–12 pair is ambiguous; never guess it.
      if (
        !ampmStart &&
        !ampmEnd &&
        Number(rawStart) >= 1 &&
        Number(rawStart) <= 12 &&
        Number(rawEnd) >= 1 &&
        Number(rawEnd) <= 12 &&
        !rawStart.startsWith("0") &&
        !rawEnd.startsWith("0") &&
        !match[0].includes(":")
      )
        continue;
      if (
        !!ampmStart !== !!ampmEnd &&
        ((!ampmStart && Number(rawStart) >= 1 && Number(rawStart) <= 12) ||
          (!ampmEnd && Number(rawEnd) >= 1 && Number(rawEnd) <= 12))
      )
        continue;
      const from = convert(rawStart, ampmStart),
        through = convert(rawEnd, ampmEnd);
      if (from !== null && through !== null && from < through)
        ranges.push({ startHour: from, endHour: through });
    }
  }
  return ranges;
}
export function assistantHoursExact(text: string, start: number, end: number) {
  return assistantHourRanges(text).some(
    (range) => range.startHour === start && range.endHour === end,
  );
}
export function assistantAvailabilityCommandText(request: AssistantRequest) {
  return (
    request.messages
      .filter((message) => message.role === "user")
      .map((message) => message.text)
      .reverse()
      .find((text) => {
        const intent = assistantIntent(
          { ...request, messages: [{ role: "user", text }] },
          "availability",
        );
        return (
          !intent.blocked &&
          (intent.direct ||
            (familyTopics.availability.test(text) &&
              /\b(?:add|extend|replace|set|make|change|update|clear|remove)\b/i.test(
                unquotedInstruction(text),
              )))
        );
      }) ?? ""
  );
}
type AvailabilityLocationChoice = Pick<
  CoachProjection["locations"][number],
  "id" | "publicName" | "updatedAt"
>;
export function assistantAvailabilityLocation<
  T extends AvailabilityLocationChoice,
>(
  active: readonly T[],
  target: AssistantJson,
  intentText: string,
  when: string,
): T | AssistantToolResult {
  if (target === null && active.length === 1) return active[0];
  if (typeof target === "string") {
    const matches = active.filter(
      (location) =>
        same(location.id, target) || same(location.publicName, target),
    );
    if (
      matches.length === 1 &&
      assistantTargetExact(
        intentText,
        matches[0],
        active,
        (location) => location.publicName,
        false,
      )
    )
      return matches[0];
  }
  return active.length
    ? needs(
        `Which training location should I use for ${when} (Europe/Berlin)? Reply with the saved location name, or choose one below.`,
        {
          choices: active.slice(0, 10).map((location) => ({
            id: location.id,
            label: location.publicName,
          })),
          href: "/profile/coach",
        },
      )
    : needs(
        "Add a training location in Profile → Locations first, then tell me where these working hours should apply.",
        { href: "/profile/coach" },
      );
}
export function assistantWeeklyHours(
  existing: readonly CoachAvailabilityRuleInput[],
  days: readonly number[],
  requested: readonly AvailabilityHour[],
  add: boolean,
): readonly CoachAvailabilityRuleInput[] | AssistantToolResult {
  const replacement = days.flatMap((isoWeekday) =>
    requested.map((hour) => ({
      ...hour,
      isoWeekday: isoWeekday as CoachAvailabilityRuleInput["isoWeekday"],
    })),
  );
  if (!add)
    return [
      ...existing.filter((hour) => !days.includes(hour.isoWeekday)),
      ...replacement,
    ];
  const merged = [...existing];
  let added = 0;
  for (const hour of replacement) {
    const prior = merged.find(
      (current) =>
        current.isoWeekday === hour.isoWeekday &&
        current.localStartTime === hour.localStartTime,
    );
    if (prior && prior.locationId !== hour.locationId)
      return needs(
        `${weekdays[hour.isoWeekday - 1]} ${hour.localStartTime}–${String(Number(hour.localStartTime.slice(0, 2)) + 1).padStart(2, "0")}:00 already has working hours at another location. Choose a different time, or change the existing location in Calendar → Availability. Nothing was changed.`,
        { href: "/coach" },
      );
    if (!prior) {
      merged.push(hour);
      added++;
    }
  }
  return added
    ? merged
    : {
        state: "ready",
        data: {
          message:
            "Those hours are already included in your working hours. Nothing was changed.",
          href: "/coach",
        },
      };
}
export function assistantAvailabilityHours(
  hours: readonly AvailabilityHour[],
  locations: readonly Pick<
    CoachProjection["locations"][number],
    "id" | "publicName"
  >[],
) {
  const groups = new Map<string, { location: string; hours: string[] }>();
  for (const range of collapseAvailabilityHours(hours)) {
    const group = groups.get(range.locationId) ?? {
      location:
        locations.find((location) => location.id === range.locationId)
          ?.publicName ?? "Unavailable venue",
      hours: [],
    };
    group.hours.push(`${range.startTime}–${range.endTime}`);
    groups.set(range.locationId, group);
  }
  return [...groups.values()];
}
const cleanName = (value: string) =>
  value
    .trim()
    .replace(/[.!?]+$/g, "")
    .trim();
export function nameExact(text: string, name: AssistantJson, family: Family) {
  if (typeof name !== "string") return false;
  if (
    [`"${name}"`, `“${name}”`, `'${name}'`].some((quote) =>
      text.toLocaleLowerCase("en").includes(quote.toLocaleLowerCase("en")),
    )
  )
    return true;
  const afterTo = /\b(?:rename|change|update)\b/i.test(text)
    ? text.match(/\bto\s+(.+?)(?:\s+(?:with|email|at)\b|$)/i)?.[1]
    : undefined;
  const extracted =
    afterTo ??
    text.match(
      /\b(?:named|called)\s+(.+?)(?:\s+(?:with|email|at)\b|$)/i,
    )?.[1] ??
    (family === "external-athletes"
      ? text.match(
          /\b(?:add|create)\s+(?:(?:an?\s+)?external\s+(?:athlete|client|contact)\s+)?(.+?)(?:\s+as\s+(?:an?\s+)?external\b|\s+(?:with|email)\b|$)/i,
        )?.[1]
      : family === "locations"
        ? text.match(/\b(?:location|venue|place)\s+(.+?)\s+at\s+/i)?.[1]
        : undefined);
  return extracted !== undefined && same(cleanName(extracted), name);
}
export function emailExact(text: string, email: AssistantJson) {
  return (
    typeof email === "string" &&
    [
      ...text.matchAll(/[^\s<>@"',;:()]+@[^\s<>@"',;:()]+\.[^\s<>@"',;:()]+/gu),
    ].some((m) => same(m[0].replace(/[.!?]+$/g, ""), email))
  );
}
export const weekdays = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];
export function assistantDates(text: string, today: string): string[] | null {
  const dates = [...text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map((m) => m[0]);
  if (dates.length === 2 && /\b(?:through|until|to)\b/i.test(text)) {
    if (!dates.every(isAvailabilityDate) || dates[1] < dates[0]) return null;
    const expanded = [];
    for (
      let d = dates[0];
      d <= dates[1] && expanded.length <= 31;
      d = day(d, 1)
    )
      expanded.push(d);
    return expanded.length <= 31 ? expanded : null;
  }
  // A weekday accompanying an absolute date describes that date, not a second
  // occurrence of the weekday in the current week.
  if (dates.length) return [...new Set(dates)].sort();
  if (/\btoday\b/i.test(text)) dates.push(today);
  if (/\btomorrow\b/i.test(text)) dates.push(day(today, 1));
  for (const [index, name] of weekdays.entries())
    if (new RegExp(`\\b(?:next |this )?${name}\\b`, "i").test(text)) {
      const current = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7;
      const offset = (index - current + 7) % 7;
      dates.push(
        day(
          today,
          /\bnext week\b/i.test(text)
            ? 7 - current + index
            : offset === 0 && new RegExp(`next ${name}`, "i").test(text)
              ? 7
              : offset,
        ),
      );
    }
  return dates.length ? [...new Set(dates)].sort() : null;
}

// Topic selection only controls read-only guidance. All mutations still pass
// through the corresponding owned command adapter and independent intent checks.
export function assistantLocationAddressTopic(request: AssistantRequest) {
  for (const message of [...request.messages].reverse()) {
    if (message.role !== "user") continue;
    const text = unquotedInstruction(message.text);
    if (/Verified address choice:/i.test(text)) return true;
    if (
      /\b(?:working hours|availability|days? off|unavailable|session types?|athletes?|clients?|contacts?|invitations?|email|e-mail)\b/i.test(
        text,
      )
    )
      return false;
    if (/\baddress(?:es)?\b/i.test(text)) return true;
    if (
      (
        [
          "session-types",
          "locations",
          "external-athletes",
          "invitations",
        ] as const
      ).some(
        (family) =>
          assistantIntent({ ...request, messages: [message] }, family).direct,
      )
    )
      return false;
  }
  return false;
}
export function assistantAvailabilityTopic(request: AssistantRequest) {
  for (const message of [...request.messages].reverse()) {
    if (message.role !== "user") continue;
    const text = unquotedInstruction(message.text);
    if (/\bsession types?\b/i.test(text)) return false;
    if (/\b(?:working hours|availability|days? off|unavailable)\b/i.test(text))
      return true;
    if (/\baddress(?:es)?\b|Verified address choice:/i.test(text)) return false;
    if (
      /\b(?:session|offering|class|athlete|client|contact|invitation)s?\b/i.test(
        text,
      ) ||
      assistantIntent({ ...request, messages: [message] }, "locations")
        .direct ||
      /\b(?:show|list|manage)\b.*\b(?:locations?|venues?|gyms?|studios?)\b/i.test(
        text,
      )
    )
      return false;
  }
  return false;
}
export function assistantAvailabilityScope(
  request: AssistantRequest,
  today: string,
) {
  const text = assistantAvailabilityCommandText(request);
  if (!text) return null;
  const explicitDate = /\b\d{4}-\d{2}-\d{2}\b|\btoday\b|\btomorrow\b/i.test(
    text,
  );
  const oneOff =
    explicitDate ||
    (/\b(?:next|this|only|particular|specific)\b/i.test(text) &&
      !/\b(?:every|each|recurring|weekly|onwards|ongoing)\b|from now on/i.test(
        text,
      ));
  return oneOff ? assistantDates(text, today) : null;
}
export function assistantAvailabilityHelp(
  request: AssistantRequest,
  active: readonly AvailabilityLocationChoice[],
  today: string,
): AssistantToolResult {
  if (assistantLocationAddressTopic(request))
    return needs(
      "Your latest request is not about working hours. Continue the location address change or tell me the action you want; nothing has been saved.",
      { href: "/profile/coach" },
    );
  const dates = assistantAvailabilityScope(request, today);
  const command = assistantAvailabilityCommandText(request);
  const timedCommand = [
    command,
    ...request.messages
      .filter((m) => m.role === "user")
      .map((m) => m.text)
      .reverse(),
  ].find(
    (text) =>
      assistantHourRanges(text).length &&
      (!dates ||
        JSON.stringify(assistantDates(text, today)) === JSON.stringify(dates)),
  );
  const ranges = assistantHourRanges(timedCommand ?? command);
  const when = [
    dates?.join(", "),
    ranges
      .map(
        (r) =>
          `${String(r.startHour).padStart(2, "0")}:00–${String(r.endHour).padStart(2, "0")}:00`,
      )
      .join("; "),
  ]
    .filter(Boolean)
    .join(" ");
  if (when && ranges.length) {
    const userText = request.messages
      .filter((m) => m.role === "user")
      .map((m) => m.text)
      .join("\n");
    const named = active.filter((location) =>
      assistantTargetExact(
        userText,
        location,
        active,
        (l) => l.publicName,
        false,
      ),
    );
    const location = assistantAvailabilityLocation(
      active,
      named.length === 1 ? named[0].id : null,
      userText,
      when,
    );
    if (isResult(location))
      return assistantRecord(location.data)
        ? { ...location, data: { ...location.data, family: "availability" } }
        : location;
    return {
      state: "ready",
      data: {
        message: `Your working-hours request is for ${when} at ${location.publicName} (Europe/Berlin)${dates ? ", only on those dates; recurring weekly hours stay unchanged" : ""}. I have the date, hours and location. Nothing has been changed.`,
        href: "/coach",
      },
    };
  }
  return {
    state: "ready",
    data: {
      message:
        'I can show or change recurring working hours, set hours for specific dates, mark days off or restore the weekly schedule on selected dates. Tell me the weekday or date, start and end times and saved training location. For example: "Set working hours for Friday next week from 3pm to 6pm at Studio, only that Friday." Nothing has been changed.',
      href: "/coach",
    },
  };
}
export function assistantRequestsLocationAddress(request: AssistantRequest) {
  const latest =
    request.messages.filter((m) => m.role === "user").at(-1)?.text ?? "";
  return /\b(?:address(?:es)?|street|pins?)\b|\bwhere\b.*\b(?:locations?|venues?|gyms?)\b/i.test(
    latest,
  );
}
// Relevance only: the caller resolves current owned records first; a verified
// pin choice and reviewed Apply are still required before any address write.
export function assistantLocationAddressFollowupEvidence(
  request: AssistantRequest,
  target: Pick<CoachProjection["locations"][number], "id" | "publicName">,
  locations: readonly Pick<
    CoachProjection["locations"][number],
    "id" | "publicName"
  >[],
) {
  const intent = assistantIntent(request, "locations");
  const question =
    request.messages
      .slice(0, -1)
      .filter((m) => m.role === "assistant")
      .at(-1)?.text ?? "";
  return (
    !intent.blocked &&
    locations.some((l) => l.id === target.id) &&
    /^Which saved training location[’']s address should I change\?/im.test(
      question,
    ) &&
    !/\b(?:working hours|availability|session|type|athlete|invite|invitation)\b/i.test(
      intent.latest,
    ) &&
    assistantTargetExact(
      intent.latest,
      target,
      locations,
      (l) => l.publicName,
      false,
    )
  );
}
type AddressListItem = {
  id: string;
  name: string;
  label: string;
  status: string;
  primary: boolean;
  addressStatus: string;
  address: string | null;
  houseNumberAvailable: boolean;
  message: string;
};
export function assistantLocationAddressPage(
  items: readonly AddressListItem[],
  offset: number,
  total: number,
): AssistantToolResult {
  let shown = items;
  const body = () => ({
    message: shown.length
      ? shown.map((i) => i.message).join("\n") +
        "\nAddress lookup: Geoapify / open data. All resolved addresses are approximate; saved names and pins are unchanged."
      : "No saved locations on this page. Nothing has been changed.",
    items: shown.map((item) => ({
      id: item.id,
      name: item.name,
      label: item.label,
      status: item.status,
      primary: item.primary,
      addressStatus: item.addressStatus,
      address: item.address,
      houseNumberAvailable: item.houseNumberAvailable,
    })),
    nextOffset: offset + shown.length < total ? offset + shown.length : null,
    href: "/profile/coach",
  });
  // Keep large Unicode labels/addresses inside the shared8192-byte result bound.
  while (shown.length > 1 && Buffer.byteLength(JSON.stringify(body())) > 7500)
    shown = shown.slice(0, -1);
  return { state: "ready", data: data(body()) };
}
