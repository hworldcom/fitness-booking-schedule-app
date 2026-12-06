import "server-only";
import { createHash } from "node:crypto";
import {
  searchLocationAddress,
  type LocationAddressSearch,
} from "@/server/location-address-search";
import { addressChoiceProof } from "./location-address-choice";
import {
  lookupLocationAddress,
  type LocationAddressLookup,
  type LocationAddressResult,
} from "@/server/location-addresses";
import { assistantCoachCommandRecord } from "@/server/db/assistant/commands";
import {
  assistantJson,
  assistantKeys,
  assistantRecord,
  parseAssistantToolResult,
  type AssistantJson,
  type AssistantRequest,
  type AssistantToolResult,
} from "@/domain/assistant";
import {
  berlinAvailabilityDate,
  collapseAvailabilityHours,
  expandAvailabilityRanges,
  isAvailabilityDate,
  type AvailabilityHour,
} from "@/domain/effective-availability";
import {
  clientFields,
  parseClientCommand,
  parseInvitationCommand,
  type ExternalClient,
} from "@/domain/external-clients";
import { parseSessionTypeCommand, sessionUuid } from "@/domain/session-types";
import type {
  CoachProjection,
  CoachAvailabilityRuleInput,
} from "@/domain/coaches";
import { withAuthorizedActor } from "@/server/authorization/service";
import {
  currentActorProjection,
  type ActorDatabaseTransaction,
} from "@/server/db/authorization/repository";
import {
  currentOwnedCoachProfileRecord,
  activeCoachGymOptions,
} from "@/server/db/coaches/repository";
import { ownedEffectiveAvailabilityRecord } from "@/server/db/coaches/effective-availability-repository";
import { ownedSessionTypes } from "@/server/db/coaches/session-type-repository";
import {
  externalClientDetail,
  externalClientsPage,
} from "@/server/db/external-clients/repository";
import { assistantPremium } from "@/server/db/assistant/repository";
import {
  AssistantError,
  type AssistantPrincipal,
  type AssistantTool,
} from "./contracts";

type Args = Record<string, AssistantJson>;
type Family =
  | "availability"
  | "session-types"
  | "locations"
  | "external-athletes"
  | "invitations";
type Plan = {
  family: Family;
  command: Args;
  summary: string;
  review: boolean;
  mapPoint?: { latitude: number; longitude: number };
};
type Schema = Record<string, AssistantJson>;
const object = (properties: Record<string, AssistantJson>): Schema => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const text = (max = 240): Schema => ({
  type: "string",
  minLength: 1,
  maxLength: max,
});
const optional = (schema: Schema): Schema => ({
  anyOf: [schema, { type: "null" }],
});
const choice = (values: string[]): Schema => ({ type: "string", enum: values });
const integer = (min: number, max: number): Schema => ({
  type: "integer",
  minimum: min,
  maximum: max,
});
const array = (items: Schema, max: number): Schema => ({
  type: "array",
  items,
  maxItems: max,
});
function valid(schema: Schema, value: AssistantJson): boolean {
  if (Array.isArray(schema.anyOf))
    return schema.anyOf.some(
      (s) => assistantRecord(s) && valid(s as Schema, value),
    );
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if (schema.type === "null") return value === null;
  if (schema.type === "string")
    return (
      typeof value === "string" &&
      value.length >= Number(schema.minLength ?? 0) &&
      value.length <= Number(schema.maxLength ?? 4000)
    );
  if (schema.type === "boolean") return typeof value === "boolean";
  if (schema.type === "number" || schema.type === "integer")
    return (
      typeof value === "number" &&
      Number.isFinite(value) &&
      (schema.type !== "integer" || Number.isSafeInteger(value)) &&
      value >= Number(schema.minimum ?? -Infinity) &&
      value <= Number(schema.maximum ?? Infinity)
    );
  if (schema.type === "array")
    return (
      Array.isArray(value) &&
      value.length <= Number(schema.maxItems) &&
      assistantRecord(schema.items) &&
      value.every((v) => valid(schema.items as Schema, v))
    );
  if (schema.type === "object")
    return (
      assistantRecord(value) &&
      assistantRecord(schema.properties) &&
      assistantKeys(value, Object.keys(schema.properties)) &&
      Object.entries(schema.properties).every(
        ([k, s]) =>
          assistantRecord(s) && valid(s as Schema, value[k] as AssistantJson),
      )
    );
  return false;
}
const digest = (args: Args) => {
  const canonical = (v: AssistantJson): AssistantJson =>
    Array.isArray(v)
      ? v.map(canonical)
      : assistantRecord(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, canonical(v[k] as AssistantJson)]),
          )
        : v;
  return createHash("sha256")
    .update(JSON.stringify(canonical(args)))
    .digest("hex");
};
const day = (date: string, offset: number) =>
  new Date(Date.parse(date + "T12:00:00Z") + offset * 86400000)
    .toISOString()
    .slice(0, 10);
const needs = (message: string, extra: Args = {}): AssistantToolResult => ({
  state: "needs-input",
  data: { message, ...extra },
});
const data = (value: unknown): AssistantJson => {
  if (!assistantJson(value)) throw new AssistantError("unavailable");
  return value;
};
async function owned<T>(
  principal: AssistantPrincipal,
  work: (tx: ActorDatabaseTransaction, coach: CoachProjection) => Promise<T>,
): Promise<T> {
  const result = await withAuthorizedActor(
    async (tx, actor) => {
      if (
        Object.entries(principal.actor).some(
          ([k, v]) => actor[k as keyof typeof actor] !== v,
        )
      )
        throw new AssistantError("denied");
      const projection = await currentActorProjection(tx, actor);
      if (
        !["approved", "demo"].includes(projection.coachAccess.status) ||
        !(await assistantPremium(tx))
      )
        throw new AssistantError("denied");
      const coach = await currentOwnedCoachProfileRecord(tx, actor);
      if (!coach) throw new AssistantError("denied");
      return work(tx, coach);
    },
    { rethrow: (e) => e instanceof AssistantError },
  );
  if (result.status !== "authorized")
    throw new AssistantError(
      result.status === "unavailable" || result.status === "preview"
        ? "unavailable"
        : "denied",
    );
  return result.value;
}
export async function stageOneCommand(
  principal: AssistantPrincipal,
  mode: "pending" | "verify" | "execute" | "ack" | "discard" | "bind",
  operation: string | null = null,
  family: Family | null = null,
  args: Args | null = null,
): Promise<AssistantToolResult | null> {
  const value = await owned(principal, (tx) =>
    assistantCoachCommandRecord(tx, mode, operation, family, args),
  );
  return commandResult(value, mode, operation);
}
export async function stageOnePending(
  tx: ActorDatabaseTransaction,
  principal: AssistantPrincipal,
) {
  if (!(await currentOwnedCoachProfileRecord(tx, principal.actor)))
    throw new AssistantError("denied");
  return commandResult(
    await assistantCoachCommandRecord(tx, "pending", null, null, null),
    "pending",
    null,
  );
}
function commandResult(value: unknown, mode: string, operation: string | null) {
  if (value === null) return null;
  const result = parseAssistantToolResult(
    value,
    mode === "pending" &&
      assistantRecord(value) &&
      typeof value.operationId === "string"
      ? value.operationId
      : (operation ?? undefined),
  );
  if (!result) throw new AssistantError("unknown");
  return result;
}
async function contacts(tx: ActorDatabaseTransaction) {
  const items: ExternalClient[] = [];
  let after: string | null = null;
  for (let page = 0; page < 50; page++) {
    const result = await externalClientsPage(tx, after);
    items.push(...result.items);
    after = result.next;
    if (!after) return items;
  }
  throw new AssistantError("unavailable");
}
const same = (a: string, b: string) =>
  a.trim().toLocaleLowerCase("en") === b.trim().toLocaleLowerCase("en");
function resolve<T extends { id: string }>(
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
const isResult = (value: unknown): value is AssistantToolResult =>
  assistantRecord(value) && typeof value.state === "string";
const conversationText = (text: string) => text.replaceAll("’", "'");
const unquotedInstruction = (text: string) =>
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
function assistantFamilyGuidance(family: Family): AssistantToolResult {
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
  Awaited<ReturnType<typeof ownedSessionTypes>>[number],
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
const mentioned = (text: string, value: AssistantJson) =>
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
const named = (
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
function nameExact(text: string, name: AssistantJson, family: Family) {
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
function emailExact(text: string, email: AssistantJson) {
  return (
    typeof email === "string" &&
    [
      ...text.matchAll(/[^\s<>@"',;:()]+@[^\s<>@"',;:()]+\.[^\s<>@"',;:()]+/gu),
    ].some((m) => same(m[0].replace(/[.!?]+$/g, ""), email))
  );
}
const weekdays = [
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
async function prepare(
  principal: AssistantPrincipal,
  family: Family,
  args: Args,
  request: AssistantRequest,
  operation: string,
): Promise<Plan | AssistantToolResult> {
  const intent = assistantIntent(request, family);
  return owned(principal, async (tx, coach) => {
    const active = coach.locations.filter(
      (location) => location.status === "active",
    );
    if (family !== "locations" && assistantLocationAddressTopic(request))
      return needs(
        "Your latest request is a location address change. Continue that change or tell me the new action you want; nothing has been saved.",
        { href: "/profile/coach" },
      );
    if (family === "session-types" && assistantAvailabilityTopic(request))
      return assistantAvailabilityHelp(
        request,
        active,
        berlinAvailabilityDate(new Date()),
      );
    const followupLocation =
      family === "availability"
        ? assistantAvailabilityFollowupLocation(request, args, active)
        : undefined;
    const relevant =
      intent.direct ||
      assistantConversationalEvidence(request, family, args) ||
      (family === "availability" &&
        assistantAvailabilityFollowupEvidence(request, args, active));
    if (
      family === "session-types" &&
      (!relevant ||
        intent.blocked ||
        assistantAmbiguousDefaultSession(intent.latest))
    )
      return assistantSessionTypeHelp(
        await ownedSessionTypes(tx, principal.actor),
      );
    if (!relevant || intent.blocked) return assistantFamilyGuidance(family);
    const requestedAction = String(args.action ?? args.mode);
    const actionWords: Record<string, RegExp> = {
      create: /\b(?:create|add)\b/i,
      edit: /\b(?:edit|update|rename|change|set|make|clear)\b/i,
      update: /\b(?:edit|update|rename|change|set|make|clear|remove)\b/i,
      archive: /\barchive\b/i,
      restore: /\brestore\b/i,
      defaults: /\bdefaults?\b/i,
      "set-primary": /\b(?:primary|main)\b/i,
      deactivate: /\b(?:deactivate|remove)\b/i,
      send: /\b(?:invite|send)\b/i,
      resend: /\bresend\b/i,
      revoke: /\brevoke\b/i,
      unavailable: /\b(?:off|unavailable)\b/i,
      custom: /\b(?:hours|availability)\b/i,
      weekly: /\b(?:hours|availability|off|unavailable)\b/i,
    };
    const exactAction =
      actionWords[requestedAction]?.test(intent.latest) ?? false;
    const plan = (command: unknown, summary: string, review = false): Plan => ({
      family,
      command: data(command) as Args,
      summary: summary.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " "),
      review: review || !intent.direct || !exactAction,
    });
    const clarify = <T extends { id: string }>(
      items: readonly T[],
      target: T,
      label: (row: T) => string,
    ) => {
      const choices = resolve(items, label(target), label);
      return isResult(choices)
        ? choices
        : needs("Choose the exact saved record before continuing.");
    };
    const selected = <T extends { id: string; publicName: string }>(
      items: readonly T[],
      name: AssistantJson,
    ) => {
      const target = resolve(items, name, (row) => row.publicName);
      return isResult(target) ||
        assistantTargetExact(
          intent.direct ? intent.latest : intent.all,
          target,
          items,
          (row) => row.publicName,
          false,
        )
        ? target
        : clarify(items, target, (row) => row.publicName);
    };
    if (family === "availability") {
      if (coach.timezone !== "Europe/Berlin")
        return needs(
          "Working-hours changes currently support Europe/Berlin scheduling.",
        );
      const today = berlinAvailabilityDate(new Date()),
        policy = await ownedEffectiveAvailabilityRecord(
          tx,
          today,
          day(today, 6),
        );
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
        dates.some(
          (d) => !isAvailabilityDate(d) || d < today || d > day(today, 30),
        )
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
    if (family === "session-types") {
      const types = await ownedSessionTypes(tx, principal.actor),
        action = String(args.action);
      if (
        ["archive", "restore", "defaults"].includes(action) &&
        ([
          "name",
          "format",
          "description",
          "color",
          "durationMinutes",
          "defaultLocation",
          "bookable",
        ].some((k) => args[k] !== null) ||
          args.clearLocation !== false)
      )
        return needs(
          "Request one type lifecycle action at a time; keep edits separate.",
        );
      if (action === "create" && args.target !== null)
        return needs(
          "Choose whether to create a new type or edit the existing one.",
        );
      if (args.clearLocation === true && args.defaultLocation !== null)
        return needs(
          "Choose a default location or clear it, rather than both.",
        );
      if (
        action === "edit" &&
        [
          "name",
          "format",
          "description",
          "color",
          "durationMinutes",
          "defaultLocation",
          "bookable",
        ].every((k) => args[k] === null) &&
        args.clearLocation === false
      )
        return needs("Specify the session type fields you want to change.");
      if (action === "defaults")
        return /\bdefaults?\b/i.test(intent.all)
          ? plan(
              { action: "defaults" },
              "Add the app’s two default session types to the empty catalog.",
              true,
            )
          : needs("Ask explicitly to add the default session types.");
      const target =
        action === "create"
          ? null
          : resolve(types, args.target, (row) => row.name);
      if (isResult(target)) return target;
      if (
        target &&
        !assistantTargetExact(
          intent.direct ? intent.latest : intent.all,
          target,
          types,
          (row) => row.name,
        )
      )
        return clarify(types, target, (row) => row.name);
      if (action === "archive" || action === "restore") {
        if (
          intent.direct &&
          !new RegExp(`\\b${action}\\b`, "i").test(intent.all)
        )
          return needs(`Specify whether to ${action} this session type.`);
        return plan(
          { action, id: target!.id, expectedRevision: target!.revision },
          `${action === "archive" ? "Archive" : "Restore"} session type “${target!.name}”. Existing bookings retain their terms.`,
          !named(intent.latest, target!) ||
            !new RegExp(`\\b${action}\\b`, "i").test(intent.latest),
        );
      }
      const current = target,
        name = args.name ?? current?.name,
        format = args.format ?? current?.format,
        duration = args.durationMinutes ?? current?.durationMinutes;
      if (!name || !format || !duration) {
        const missing = [
          !name && "name",
          !format && "private or group format",
          !duration && "duration (60, 75 or 90 minutes)",
        ].filter(Boolean);
        return needs(
          `What ${missing.join(" and ")} would you like for this session type? You can reply with just the missing details.`,
        );
      }
      if (args.name !== null && !mentioned(intent.all, args.name))
        return needs("Specify the exact session type name you want.");
      if (
        args.durationMinutes !== null &&
        !assistantDurationExact(intent.all, Number(args.durationMinutes))
      )
        return needs("Specify the exact supported duration.");
      const fieldMentioned = (text: string, key: "description" | "color") =>
        key === "description" && args.description === ""
          ? /\b(?:clear|remove|empty)\b.*\bdescription\b/i.test(text)
          : mentioned(text, args[key]);
      for (const key of ["description", "color"] as const)
        if (args[key] !== null && !fieldMentioned(intent.all, key))
          return needs(`Specify the ${key} to change.`);
      if (args.format !== null && !mentioned(intent.all, args.format))
        return needs("Specify private or group format.");
      if (
        intent.direct &&
        args.bookable !== null &&
        !/\b(?:bookable|booking|bookings)\b/i.test(intent.all)
      )
        return needs("Specify whether this type should accept bookings.");
      if (intent.direct && args.bookable !== null) {
        const negative =
          /\b(?:not bookable|unbookable|disable bookings?|stop bookings?)\b/i.test(
            intent.all,
          );
        if (args.bookable === negative)
          return needs(
            "Specify whether to enable or disable bookings for this type.",
          );
      }
      let locationId = current?.defaultLocationId ?? null;
      if (args.defaultLocation !== null) {
        const location = selected(active, args.defaultLocation);
        if (isResult(location)) return location;
        if (!named(intent.all, location))
          return needs("Specify the exact default location.");
        locationId = location.id;
      }
      if (args.clearLocation === true) {
        if (
          !/\b(?:clear|remove|no)\b.*\b(?:location|venue)\b/i.test(intent.all)
        )
          return needs("Specify that the default location should be cleared.");
        locationId = null;
      }
      const command = {
        action: "save",
        id: current?.id ?? operation,
        expectedRevision: current?.revision ?? -1,
        format,
        name,
        description: args.description ?? current?.description ?? "",
        color: args.color ?? current?.color ?? "#2563eb",
        durationMinutes: duration,
        defaultLocationId: locationId,
        bookable: args.bookable ?? current?.bookable ?? true,
      };
      if (!parseSessionTypeCommand({ commandId: operation, ...command }))
        return needs(
          "This type needs valid fields. Supported durations are 60, 75 and 90 minutes; archived types must be restored before editing.",
        );
      const explicitFields =
        [args.name, args.durationMinutes, args.format, args.defaultLocation]
          .filter((v) => v !== null)
          .every((v) => mentioned(intent.latest, v)) &&
        (["description", "color"] as const).every(
          (key) => args[key] === null || fieldMentioned(intent.latest, key),
        );
      return plan(
        command,
        `${current ? "Update" : "Create"} ${format} session type “${name}”, ${duration} minutes${locationId ? ", at " + active.find((l) => l.id === locationId)?.publicName : " with no default location"}, ${command.bookable ? "bookable" : "not bookable"}${args.description !== null ? ", description: " + String(args.description) : ""}${args.color !== null ? ", color: " + String(args.color) : ""}. Existing bookings retain their terms.`,
        String(command.description).length > 300 ||
          !explicitFields ||
          (args.name !== null &&
            !nameExact(intent.latest, args.name, family)) ||
          (args.durationMinutes !== null &&
            !new RegExp(
              `\\b${args.durationMinutes}\\s*[-–]?\\s*(?:minutes?|mins?)\\b`,
              "i",
            ).test(intent.latest)) ||
          (!!current && !named(intent.latest, current)) ||
          (args.clearLocation === true &&
            !/\b(?:clear|remove|no)\b.*\b(?:location|venue)\b/i.test(
              intent.latest,
            )) ||
          (args.bookable !== null &&
            !/\b(?:bookable|booking|bookings)\b/i.test(intent.latest)),
      );
    }
    if (family === "locations") {
      const action = String(args.action),
        target =
          action === "create" ? null : selected(coach.locations, args.target);
      if (isResult(target)) return target;
      if (
        ["set-primary", "deactivate"].includes(action) &&
        ["publicName", "label", "gym", "latitude", "longitude"].some(
          (k) => args[k] !== null,
        )
      )
        return needs(
          "Keep location details separate from primary/deactivation changes.",
        );
      if (
        action === "create" &&
        (args.target !== null || args.replacement !== null)
      )
        return needs(
          "Choose a new location creation or a change to an existing location.",
        );
      if (
        action === "update" &&
        ["publicName", "label", "gym", "latitude", "longitude"].every(
          (k) => args[k] === null,
        )
      )
        return needs("Specify the location details to change.");
      if (
        target &&
        !assistantTargetExact(
          intent.direct ? intent.latest : intent.all,
          target,
          coach.locations,
          (row) => row.publicName,
        )
      )
        return needs("Specify the exact saved location you want to change.");
      if (action === "set-primary" || action === "deactivate") {
        if (
          intent.direct &&
          action === "set-primary" &&
          !/primary|main/i.test(intent.all)
        )
          return needs("Specify which location should become primary.");
        if (
          intent.direct &&
          action === "deactivate" &&
          !/remove|deactivate/i.test(intent.all)
        )
          return needs("Ask explicitly to deactivate this location.");
        const primary = active.find((l) => l.isPrimary);
        if (action === "set-primary") {
          if (!primary)
            return needs("Choose an existing active primary location first.");
          return plan(
            {
              action,
              locationId: target!.id,
              expectedUpdatedAt: target!.updatedAt,
              primaryLocationId: primary.id,
              primaryUpdatedAt: primary.updatedAt,
            },
            `Make “${target!.publicName}” the primary location. Booked venue snapshots are retained.`,
            !named(intent.latest, target!) ||
              !/primary|main/i.test(intent.latest),
          );
        }
        const replacement =
          args.replacement === null ? null : selected(active, args.replacement);
        if (isResult(replacement)) return replacement;
        if (replacement && !named(intent.all, replacement))
          return needs("Specify the exact replacement location.");
        if (target!.isPrimary && !replacement)
          return needs(
            "Choose an active replacement before deactivating the primary location.",
          );
        return plan(
          {
            action,
            locationId: target!.id,
            expectedUpdatedAt: target!.updatedAt,
            replacementId: replacement?.id ?? null,
            replacementUpdatedAt: replacement?.updatedAt ?? null,
          },
          `Deactivate “${target!.publicName}”${replacement ? " and use “" + replacement.publicName + "” as primary" : ""}. Saved future availability at this venue closes; confirmed venue snapshots are retained.`,
          !named(intent.latest, target!) ||
            (!!replacement && !named(intent.latest, replacement)),
        );
      }
      if (args.publicName !== null && !mentioned(intent.all, args.publicName))
        return needs("Specify the exact location name.");
      if (args.label !== null && !mentioned(intent.all, args.label))
        return needs("Specify the exact public address/label.");
      let gymId = target?.selectedGymId ?? null,
        latitude = target?.location.latitude ?? null,
        longitude = target?.location.longitude ?? null,
        label = args.label ?? target?.location.label ?? null,
        name = args.publicName ?? target?.publicName ?? null,
        source = target?.location.source ?? "manual",
        provider = target?.location.provider ?? null;
      if (args.gym !== null) {
        const gyms = await activeCoachGymOptions(tx, principal.actor);
        const gym = resolve(gyms, args.gym, (row) => row.name);
        if (isResult(gym)) return gym;
        if (
          !assistantTargetExact(intent.all, gym, gyms, (row) => row.name, false)
        )
          return clarify(gyms, gym, (row) => row.name);
        gymId = gym.id;
        latitude = null;
        longitude = null;
        label = null;
        source = "manual";
        provider = null;
        name = null;
      } else if (args.latitude !== null || args.longitude !== null) {
        if (
          typeof args.latitude !== "number" ||
          typeof args.longitude !== "number" ||
          !mentioned(intent.all, args.latitude) ||
          !mentioned(intent.all, args.longitude)
        )
          return needs(
            "Choose the exact map location in your coach profile; an address alone cannot confirm coordinates.",
            { href: "/profile/coach" },
          );
        gymId = null;
        latitude = args.latitude;
        longitude = args.longitude;
        source = "manual";
        provider = null;
      }
      if (
        !gymId &&
        (!name || !label || latitude === null || longitude === null)
      )
        return needs(
          "Select and confirm the location in your coach profile, or provide its exact public name, address and confirmed coordinates.",
          { href: "/profile/coach" },
        );
      if (
        target &&
        args.label !== null &&
        args.label !== target.location.label &&
        args.latitude === null &&
        args.longitude === null &&
        args.gym === null
      )
        return needs(
          "Confirm the new address on the map before changing its coordinates.",
          { href: "/profile/coach" },
        );
      if (source === "fixture" && action === "update")
        return needs(
          "Confirm this fixture venue through the normal location editor before updating it.",
          { href: "/profile/coach" },
        );
      if (gymId) {
        latitude = null;
        longitude = null;
        label = null;
        source = "manual";
        provider = null;
      }
      const pair = intent.latest.match(
        /\b(?:confirmed\s+)?coordinates\s*[:=]?\s*([-+]?\d+(?:\.\d+)?)\s*[,;]\s*([-+]?\d+(?:\.\d+)?)/i,
      );
      const exactPoint =
        (args.latitude === null && args.longitude === null) ||
        (!!pair &&
          Number(pair[1]) === args.latitude &&
          Number(pair[2]) === args.longitude);
      return plan(
        {
          action,
          ...(target
            ? { locationId: target.id, expectedUpdatedAt: target.updatedAt }
            : {}),
          publicName: name,
          gymId,
          publicLocationLabel: label,
          latitude,
          longitude,
          locationSource: source,
          locationProvider: provider,
        },
        `${target ? "Update" : "Create"} location “${name ?? args.gym}”${label ? " at " + label : ""}${gymId ? " using the saved gym" : " (" + latitude + ", " + longitude + ")"}. Existing booked venue snapshots are retained.`,
        (!!target && !named(intent.latest, target)) ||
          (args.publicName !== null &&
            !nameExact(intent.latest, args.publicName, family)) ||
          !exactPoint ||
          [args.publicName, args.label, args.gym, args.latitude, args.longitude]
            .filter((v) => v !== null)
            .some((v) => !mentioned(intent.latest, v)),
      );
    }
    const all = await contacts(tx),
      target =
        args.action === "create"
          ? null
          : resolve(all, args.target, (row) => row.name, args.matchEmail);
    if (isResult(target)) return target;
    if (
      target &&
      !assistantTargetExact(
        intent.direct ? intent.latest : intent.all,
        target,
        all,
        (row) => row.name,
      )
    )
      return clarify(all, target, (row) => row.name);
    if (family === "external-athletes") {
      if (
        args.action === "create" &&
        (args.target !== null ||
          args.matchEmail !== null ||
          args.clearEmail !== false)
      )
        return needs(
          "Choose a new external athlete or an edit to an existing record.",
        );
      if (
        args.action === "update" &&
        args.name === null &&
        args.email === null &&
        args.clearEmail === false
      )
        return needs("Specify the athlete’s name/email change.");
      if (args.clearEmail === true && args.email !== null)
        return needs("Choose an email to save or clear it, rather than both.");
      const name = args.name ?? target?.name,
        email =
          args.clearEmail === true
            ? null
            : (args.email ?? target?.email ?? null);
      if (
        !name ||
        (args.name !== null && !mentioned(intent.all, args.name)) ||
        (args.email !== null && !emailExact(intent.all, args.email))
      )
        return needs(
          "Provide the athlete’s exact name and any email you want to save. Email is optional when adding an athlete.",
        );
      if (
        args.clearEmail === true &&
        !/\b(?:clear|remove|delete)\b.*\bemail\b/i.test(intent.all)
      )
        return needs("Ask explicitly to clear the saved email.");
      const fields = clientFields({ name, email });
      if (!fields) return needs("Use a valid name and optional email address.");
      const command = {
        action: args.action,
        operationId: operation,
        ...(target ? { id: target.id, revision: target.revision } : {}),
        ...fields,
      };
      if (!parseClientCommand(command))
        return needs("Review this external athlete’s fields before saving.");
      return plan(
        command,
        `${target ? "Update" : "Add"} external athlete “${fields.name}”, ${email ? "email " + email : "without an email"}. This does not create an account, claim history or send an invitation.`,
        (!!target && !named(intent.latest, target)) ||
          (args.name !== null &&
            !nameExact(intent.latest, args.name, family)) ||
          (args.email !== null && !emailExact(intent.latest, args.email)) ||
          [args.name, args.email]
            .filter((v) => v !== null)
            .some((v) => !mentioned(intent.latest, v)) ||
          args.clearEmail === true,
      );
    }
    const details = await externalClientDetail(tx, target!.id, 0),
      action = String(args.action);
    if (
      intent.direct &&
      !new RegExp(
        action === "send" ? "\\b(?:invite|send)\\b" : `\\b${action}\\b`,
        "i",
      ).test(intent.all)
    )
      return needs(`Ask explicitly to ${action} this invitation.`);
    if (action !== "revoke" && !target!.email)
      return needs(
        "Save an email for this external athlete before inviting them.",
      );
    const command = {
      action,
      operationId: operation,
      externalClientId: target!.id,
      clientRevision: target!.revision,
      expectedInvitationId: details.invitation?.id ?? null,
      expectedRevision: details.invitation?.revision ?? null,
    };
    if (!parseInvitationCommand(command))
      return needs("Reload the current invitation before making this change.");
    return plan(
      command,
      `${action === "revoke" ? "Revoke" : "Queue " + (action === "resend" ? "a replacement" : "an")} invitation for “${target!.name}”${action === "revoke" ? "" : " at saved email " + target!.email}. Delivery, recipient acceptance and history claim remain separate.`,
      !named(intent.latest, target!) ||
        !new RegExp(
          action === "send" ? "\\b(?:invite|send)\\b" : `\\b${action}\\b`,
          "i",
        ).test(intent.latest),
    );
  });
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
export function stageOneTools({
  locationAddresses = lookupLocationAddress,
  locationAddressSearch = searchLocationAddress,
}: {
  locationAddresses?: LocationAddressLookup;
  locationAddressSearch?: LocationAddressSearch;
} = {}): readonly AssistantTool[] {
  const requests = new WeakMap<object, AssistantRequest>(),
    plans = new Map<string, Pick<Plan, "summary" | "review" | "mapPoint">>();
  const selectedAddress = (request: AssistantRequest) => {
    const latest =
      request.messages.filter((m) => m.role === "user").at(-1)?.text ?? "";
    const match = latest.match(
      /^Use the exact record ([0-9a-f-]{36}) for the previous requested change\.\nVerified address choice: ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43})$/,
    );
    return match ? { id: match[1], proof: match[2] } : null;
  };
  const prepareAddress = async (
    p: AssistantPrincipal,
    a: Args,
    request: AssistantRequest,
    signal: AbortSignal,
  ): Promise<Plan | AssistantToolResult> => {
    const intent = assistantIntent(request, "locations"),
      selection = selectedAddress(request);
    if (intent.blocked)
      return needs(
        "Tell me the location address you want to add or change. Questions and drafts do not save changes.",
      );
    if (selection) {
      const choice = addressChoiceProof.verify(selection.proof, p);
      if (!choice || choice.id !== selection.id)
        return needs(
          "This address selection expired or is no longer valid. Search the address again and choose a fresh result.",
        );
      const preceding = request.messages
        .filter((m) => m.role === "user")
        .slice(0, -1);
      const issuedIndex = preceding.findLastIndex(
        (m) =>
          createHash("sha256").update(m.text).digest("hex") ===
          choice.intentHash,
      );
      if (
        issuedIndex < 0 ||
        preceding
          .slice(issuedIndex + 1)
          .some(
            (m) =>
              !/^\s*(?:what|where|how|is|are|can you show)\b/i.test(m.text) ||
              /\b(?:working hours|availability|session types?|athletes?|invitations?|never mind|forget|cancel|do not|don't)\b/i.test(
                m.text,
              ),
          )
      )
        return needs(
          "That address choice belongs to an older request. Tell me the location and address again so I can prepare a fresh change.",
        );
      if (
        (a.action !== null && a.action !== choice.action) ||
        (a.publicName !== null &&
          a.publicName !== undefined &&
          !same(String(a.publicName), choice.name)) ||
        (a.address !== null &&
          a.address !== undefined &&
          !same(String(a.address), choice.query) &&
          !same(String(a.address), choice.label))
      )
        return needs(
          "That proposal differs from the address you selected. Tell me the new change and search again; nothing has been saved.",
        );
      return owned(p, async (_tx, coach) => {
        const target = choice.target
          ? coach.locations.find((l) => l.id === choice.target)
          : null;
        if (
          choice.action === "update" &&
          (!target ||
            target.updatedAt !== choice.revision ||
            target.status !== "active")
        )
          return {
            state: "conflict",
            data: {
              message:
                "This location changed after the address search. Search again to review its latest details. Nothing has been saved.",
              href: "/profile/coach",
            },
          };
        if (
          a.target !== null &&
          a.target !== undefined &&
          (!target ||
            (!same(String(a.target), target.id) &&
              !same(String(a.target), target.publicName)))
        )
          return needs(
            "The selected address belongs to a different location change. Search again for the intended location.",
          );
        return {
          family: "locations",
          review: true,
          command: {
            action: choice.action,
            ...(target
              ? { locationId: target.id, expectedUpdatedAt: choice.revision }
              : {}),
            publicName: choice.name,
            gymId: null,
            publicLocationLabel: choice.label,
            latitude: choice.latitude,
            longitude: choice.longitude,
            locationSource: "permanent-geocoding",
            locationProvider: "geoapify",
          },
          summary: `${target ? "Update address for" : "Create"} location “${choice.name}”${target ? " from " + target.location.label + " to " : " at "}${choice.label}. ${target ? "Working-hours rules and session-type defaults keep using this saved location. Separately saved locations stay unchanged. " : ""}${target?.selectedGymId ? "This replaces the saved gym selection with an independent address. " : ""}Selected map pin: ${choice.latitude}, ${choice.longitude}. Apply confirms this address and pin. Existing booked venue snapshots are retained.`,
          mapPoint: { latitude: choice.latitude, longitude: choice.longitude },
        };
      });
    }
    const relevant =
      intent.direct || assistantConversationalEvidence(request, "locations", a);
    if (!["create", "update"].includes(String(a.action)))
      return needs(
        "Choose adding a new location or editing an existing location’s address.",
      );
    const query =
      typeof a.address === "string"
        ? a.address.trim().replace(/\s+/g, " ")
        : "";
    const users = request.messages
      .filter((m) => m.role === "user")
      .map((m) => m.text)
      .join("\n");
    const createCue =
      /\b(?:add|create)\b|\b(?:new|another)\s+(?:training\s+)?(?:location|venue|studio|gym)\b/i;
    const updateCue =
      /\b(?:change|update|edit|move|relocate)\b|\b(?:add|set)\s+(?:an?\s+)?(?:street\s+)?address\b/i;
    const actionText = request.messages
      .filter((m) => m.role === "user")
      .map((m) => m.text)
      .reverse()
      .find(
        (text) =>
          !assistantIntent(
            { ...request, messages: [{ role: "user", text }] },
            "locations",
          ).blocked &&
          (createCue.test(text) || updateCue.test(text)),
      );
    if (
      (a.action === "create" && (!actionText || !createCue.test(actionText))) ||
      (a.action === "update" &&
        actionText &&
        createCue.test(actionText) &&
        !updateCue.test(actionText))
    )
      return needs(
        "Are you adding a new training location or changing an existing location’s address? Tell me which change you want; nothing has been saved.",
      );
    if (
      query.length < 3 ||
      query.length > 160 ||
      !users
        .replace(/\s+/g, " ")
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase())
    )
      return needs(
        "What street address in Berlin should I search for? Include the house number if you know it.",
      );
    const context = await owned(p, async (_tx, coach) => {
      if (a.action === "create" && a.target !== null && a.target !== undefined)
        return needs(
          "Are you creating a new location or changing an existing location’s address? Keep those changes separate.",
        );
      if (
        a.action === "update" &&
        (a.target === null || a.target === undefined)
      )
        return needs(
          "Which saved training location’s address should I change? Choose its name below or tell me the saved name.",
          {
            choices: data(
              coach.locations
                .filter((l) => l.status === "active")
                .slice(0, 10)
                .map((l) => ({ id: l.id, label: l.publicName })),
            ),
            href: "/profile/coach",
          },
        );
      const target =
        a.action === "update"
          ? resolve(coach.locations, a.target, (l) => l.publicName)
          : null;
      if (isResult(target)) return target;
      if (
        !relevant &&
        !(
          target &&
          assistantLocationAddressFollowupEvidence(
            request,
            target,
            coach.locations,
          )
        )
      )
        return needs(
          "Tell me which location to add or edit and its new street address.",
        );
      if (
        target &&
        (!assistantTargetExact(
          intent.all,
          target,
          coach.locations,
          (l) => l.publicName,
        ) ||
          target.status !== "active")
      )
        return needs(
          "Which active saved location’s address should I change? Use its exact saved name.",
        );
      const name =
        typeof a.publicName === "string"
          ? a.publicName.trim()
          : target?.publicName;
      if (
        !name ||
        name.length < 2 ||
        name.length > 240 ||
        /[\u0000-\u001f]/.test(name) ||
        (!target && !mentioned(users, name)) ||
        (a.publicName !== null &&
          a.publicName !== undefined &&
          !mentioned(users, name))
      )
        return needs("What name should I give this training location?");
      return {
        action: a.action as "create" | "update",
        target: target?.id ?? null,
        revision: target?.updatedAt ?? null,
        name,
        query,
        intentHash: createHash("sha256")
          .update(
            request.messages.filter((m) => m.role === "user").at(-1)!.text,
          )
          .digest("hex"),
      };
    });
    if (isResult(context)) return context;
    const found = await locationAddressSearch(query, signal);
    if (signal.aborted)
      return needs("Address search stopped. No location has been saved.");
    if (found.status !== "ready")
      return needs(
        "Address search is currently unavailable. Try again later, or use the location editor to enter and confirm a map pin manually.",
        { href: "/profile/coach" },
      );
    if (!found.candidates.length)
      return needs(
        "No street address matched in Berlin. Add more details or a house number and try again. Nothing has been saved.",
      );
    return owned(p, async (_tx, coach) => {
      if (
        context.target &&
        !coach.locations.some(
          (l) =>
            l.id === context.target &&
            l.updatedAt === context.revision &&
            l.status === "active",
        )
      )
        return needs(
          "This location changed during the search. Search again to use its latest details.",
        );
      const candidates = found.candidates
        .map((candidate) => ({
          ...candidate,
          label: candidate.label
            .replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ")
            .trim(),
        }))
        .filter(
          (candidate) =>
            candidate.label.length >= 2 &&
            candidate.label.length <= 240 &&
            !/[<>]/.test(candidate.label),
        );
      if (!candidates.length)
        return needs(
          "The address service returned no usable street address. Refine the Berlin address and try again.",
        );
      const choices = candidates.slice(0, 3).map((candidate) => {
        const { choice, proof } = addressChoiceProof.issue(
          {
            ...context,
            label: candidate.label,
            latitude: Math.round(candidate.latitude * 1e6) / 1e6,
            longitude: Math.round(candidate.longitude * 1e6) / 1e6,
          },
          p,
        );
        return {
          id: choice.id,
          label: choice.label,
          detail: `Map pin ${choice.latitude}, ${choice.longitude}`,
          latitude: choice.latitude,
          longitude: choice.longitude,
          addressProof: proof,
        };
      });
      while (
        choices.length > 1 &&
        Buffer.byteLength(JSON.stringify(choices)) > 6500
      )
        choices.pop();
      return needs(
        `Choose the matching address for “${context.name}” and check its map pin. Then review and Apply to save. Address search: Geoapify / open data. Nothing has been saved.`,
        {
          family: "location-addresses",
          choices: data(choices),
          href: "/profile/coach",
        },
      );
    });
  };
  const tool = (
    name: string,
    description: string,
    properties: Record<string, AssistantJson>,
    execute: AssistantTool["execute"],
  ): AssistantTool => {
    const parameters = object(properties);
    return {
      definition: { name, description, parameters },
      mutation: false,
      parse: (value) =>
        assistantJson(value) &&
        assistantRecord(value) &&
        valid(parameters, value)
          ? (value as Args)
          : null,
      allowed: (request, args) => {
        requests.set(args, request);
        return true;
      },
      execute,
    };
  };
  const change = (
    family: Family,
    name: string,
    description: string,
    properties: Record<string, AssistantJson>,
  ): AssistantTool => ({
    ...tool(name, description, properties, async (_p, _a, operation) => {
      const plan = plans.get(operation);
      if (!plan) return { state: "unknown", operationId: operation };
      return {
        state: "needs-input",
        operationId: operation,
        data: {
          message: plan.summary,
          applyMode: plan.review ? "review" : "direct",
          ...(plan.mapPoint ? { mapPoint: plan.mapPoint } : {}),
          href:
            family === "session-types"
              ? "/coach/session-types"
              : family === "locations"
                ? "/profile/coach"
                : family === "external-athletes" || family === "invitations"
                  ? "/coach/athletes/external"
                  : "/coach",
        },
      };
    }),
    mutation: true,
    ...(name === "change_location_address"
      ? {
          continuation: (request: AssistantRequest) => {
            if (!selectedAddress(request)) return null;
            // Stable neutral arguments let the ordinary journal recover a prior
            // binding even after choice expiry. Bind alone verifies all proof
            // authority before preparing any new command.
            return {
              action: null,
              target: null,
              publicName: null,
              address: null,
            };
          },
        }
      : {}),
    allowed: (request, args) => {
      requests.set(args, request);
      return true;
    },
    bind: async (
      principal,
      args,
      operation,
      signal = new AbortController().signal,
    ) => {
      const previous = await stageOneCommand(
        principal,
        "verify",
        operation,
        family,
        { intentDigest: digest(args) },
      );
      if (previous) return previous;
      const request = requests.get(args);
      if (!request) return needs("Repeat the exact requested change.");
      if (family !== "locations" && selectedAddress(request))
        return needs(
          "This address choice belongs to a training location change. Continue that address change or tell me the new action you want.",
        );
      const latest =
        request.messages.filter((m) => m.role === "user").at(-1)?.text ?? "";
      const typedAddress =
        family === "locations" &&
        name === "change_location" &&
        ["create", "update"].includes(String(args.action)) &&
        args.gym === null &&
        args.latitude === null &&
        args.longitude === null &&
        typeof args.label === "string" &&
        args.label.length >= 3 &&
        latest.toLocaleLowerCase().includes(args.label.toLocaleLowerCase()) &&
        (args.action === "create" ||
          /\b(?:address|street|relocate|move)\b/i.test(latest));
      const plan =
        name === "change_location_address" ||
        typedAddress ||
        (family === "locations" && selectedAddress(request))
          ? await prepareAddress(
              principal,
              typedAddress
                ? {
                    action: args.action,
                    target: args.target,
                    publicName: args.publicName,
                    address: args.label,
                  }
                : args,
              request,
              signal,
            )
          : await prepare(principal, family, args, request, operation);
      if (isResult(plan))
        return assistantRecord(plan.data) && Array.isArray(plan.data.choices)
          ? {
              ...plan,
              data: {
                ...plan.data,
                family: plan.data.family ?? family,
              } as AssistantJson,
            }
          : plan;
      if (plan.summary.length > 2000)
        return needs(
          "This change is too large for a clear chat review. Use the coach workspace or narrow the requested scope.",
        );
      const bound = await stageOneCommand(
        principal,
        "bind",
        operation,
        family,
        {
          intentDigest: digest(args),
          command: plan.command,
          summary: plan.summary,
        },
      );
      if (bound) return bound;
      plans.set(operation, {
        summary: plan.summary,
        review: plan.review,
        mapPoint: plan.mapPoint,
      });
      return null;
    },
    recover: (principal, args, operation) =>
      stageOneCommand(principal, "verify", operation, family, {
        intentDigest: digest(args),
      }),
  });
  const pageProps = { offset: integer(0, 1000) };
  const readLocationAddresses: AssistantTool["execute"] = async (
    p,
    a,
    _operation,
    signal,
  ) => {
    const request = requests.get(a);
    if (!request || !assistantRequestsLocationAddress(request))
      return needs(
        "Ask which saved training locations’ addresses you would like to see. Nothing has been changed.",
      );
    const offset = Number(a.offset);
    const snapshot = await owned(p, async (_tx, coach) =>
      coach.locations.slice(offset, offset + 10),
    );
    const resolved = new Map<string, LocationAddressResult>();
    let next = 0;
    const worker = async () => {
      while (next < snapshot.length && !signal.aborted) {
        const location = snapshot[next++];
        resolved.set(
          location.id,
          await locationAddresses(location.location, signal),
        );
      }
    };
    // External requests never hold the owned database transaction open.
    await Promise.all([worker(), worker()]);
    return owned(p, async (_tx, coach) => {
      const items = coach.locations
        .slice(offset, offset + 10)
        .map((location) => {
          const original = snapshot.find((l) => l.id === location.id);
          const lookup =
            original?.updatedAt === location.updatedAt
              ? resolved.get(location.id)
              : undefined;
          const status = lookup?.status ?? "unavailable";
          return {
            id: location.id,
            name: location.publicName,
            label: location.location.label,
            status: location.status,
            primary: location.isPrimary,
            addressStatus: status,
            address:
              lookup?.status === "approximate" ? lookup.address.address : null,
            houseNumberAvailable:
              lookup?.status === "approximate"
                ? lookup.address.houseNumberAvailable
                : false,
            message:
              lookup?.status === "approximate"
                ? `${location.publicName} — approximate address: ${lookup.address.address}${lookup.address.houseNumberAvailable ? "" : ". House number unavailable"}.`
                : `${location.publicName} — ${status === "not-found" ? "No street address could be resolved from this pin" : !lookup ? "This location changed during lookup; ask again to use its latest pin" : lookup.status === "unavailable" && lookup.reason === "configuration" ? "Address lookup is not enabled yet" : lookup.status === "unavailable" && lookup.reason === "quota" ? "Address lookup is busy or has reached its provider limit; try again shortly" : "The address service could not return a usable result; try again later"}. Saved label: ${location.location.label}.`,
          };
        });
      return assistantLocationAddressPage(
        items,
        offset,
        coach.locations.length,
      );
    });
  };
  const listTypes = tool(
    "list_session_types",
    "Read your session types. Paginated; descriptions are omitted unless needed for the change.",
    pageProps,
    (p, a) =>
      owned(p, async (tx, coach) => {
        const request = requests.get(a);
        if (request && assistantAvailabilityTopic(request))
          return assistantAvailabilityHelp(
            request,
            coach.locations.filter((l) => l.status === "active"),
            berlinAvailabilityDate(new Date()),
          );
        const rows = await ownedSessionTypes(tx, p.actor),
          offset = Number(a.offset),
          items = rows.slice(offset, offset + 10).map((r) => ({
            id: r.id,
            name: r.name,
            format: r.format,
            durationMinutes: r.durationMinutes,
            archived: r.archived,
            bookable: r.bookable,
            revision: r.revision,
            defaultLocation: r.defaultLocationId
              ? (coach.locations.find((l) => l.id === r.defaultLocationId)
                  ?.publicName ?? null)
              : null,
          }));
        return {
          state: "ready",
          data: data({
            message: `${items.length} session types on this page: ${items.map((r) => `${r.name} (${r.format}, ${r.durationMinutes} minutes${r.archived ? ", archived" : ""})`).join("; ") || "none"}. I can create, edit, archive or restore a session type. Tell me which type and what to change, or provide a new name, private/group format and 60, 75 or 90 minute duration.`,
            items,
            nextOffset: offset + 10 < rows.length ? offset + 10 : null,
            href: "/coach/session-types",
          }),
        };
      }),
  );
  const listLocations = tool(
    "list_locations",
    "Read your saved training locations and primary status. For street addresses from saved pins use get_location_addresses.",
    pageProps,
    (p, a, operation, signal) => {
      const request = requests.get(a);
      if (request && assistantRequestsLocationAddress(request))
        return readLocationAddresses(p, a, operation, signal);
      return owned(p, async (_tx, coach) => {
        const offset = Number(a.offset),
          items = coach.locations.slice(offset, offset + 10).map((l) => ({
            id: l.id,
            name: l.publicName,
            label: l.location.label,
            status: l.status,
            primary: l.isPrimary,
          }));
        return {
          state: "ready",
          data: data({
            message: `${items.length} locations on this page.`,
            items,
            nextOffset:
              offset + 10 < coach.locations.length ? offset + 10 : null,
            href: "/profile/coach",
          }),
        };
      });
    },
  );
  const listContacts = tool(
    "list_external_athletes",
    "List coach-owned external contacts. They are not Auth accounts. Use the cursor for further pages.",
    { after: optional(text(36)) },
    (p, a) =>
      owned(p, async (tx) => {
        if (a.after !== null && !sessionUuid(a.after))
          return needs("Use a current page cursor.");
        const page = await externalClientsPage(tx, a.after as string | null);
        const items = page.items.slice(0, 10).map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          linked: r.linkedProfileId !== null,
        }));
        return {
          state: "ready",
          data: data({
            message: `${items.length} external athletes on this page.`,
            items,
            next: page.items.length > 10 ? page.items[9].id : page.next,
            href: "/coach/athletes/external",
          }),
        };
      }),
  );
  const details = tool(
    "get_external_athlete",
    "Read an owned contact and its current invitation. Does not expose unrelated session history.",
    { target: text(120), matchEmail: optional(text(254)) },
    (p, a) =>
      owned(p, async (tx) => {
        const target = resolve(
          await contacts(tx),
          a.target,
          (row) => row.name,
          a.matchEmail,
        );
        if (isResult(target)) return target;
        const value = await externalClientDetail(tx, target.id, 0);
        return {
          state: "ready",
          data: data({
            message: `Current contact: ${value.client.name}.`,
            athlete: {
              id: target.id,
              name: target.name,
              email: target.email,
              linked: target.linkedProfileId !== null,
            },
            invitation: value.invitation,
            href: "/coach/athletes/external",
          }),
        };
      }),
  );
  const availability = tool(
    "get_availability",
    "Read complete start–end working-hours ranges by location, for the recurring week or at most seven date overrides in the Berlin 30-day horizon. Each range includes its closing time.",
    { section: choice(["weekly", "dates"]), from: optional(text(10)) },
    (p, a) =>
      owned(p, async (tx, coach) => {
        if (coach.timezone !== "Europe/Berlin")
          return needs(
            "Working-hours reads currently support Europe/Berlin scheduling.",
          );
        const today = berlinAvailabilityDate(new Date()),
          from = typeof a.from === "string" ? a.from : today;
        if (!isAvailabilityDate(from) || from < today || from > day(today, 30))
          return needs("Choose a date within the next 30 days in Berlin.");
        const through =
            day(from, 6) < day(today, 30) ? day(from, 6) : day(today, 30),
          policy = await ownedEffectiveAvailabilityRecord(tx, from, through);
        const compact = (hours: readonly AvailabilityHour[]) =>
          assistantAvailabilityHours(hours, coach.locations);
        const items =
          a.section === "weekly"
            ? [1, 2, 3, 4, 5, 6, 7].map((d) => ({
                weekday: weekdays[d - 1],
                hours: compact(
                  policy.weeklyHours.filter((h) => h.isoWeekday === d),
                ),
              }))
            : policy.dates.map((d) => ({
                date: d.date,
                mode: d.mode,
                hours: compact(d.hours),
              }));
        return {
          state: "ready",
          data: data({
            message:
              a.section === "weekly"
                ? "Current recurring weekly hours."
                : `Date overrides from ${from} through ${through}; other dates follow weekly hours.`,
            today,
            timezone: "Europe/Berlin",
            revision: policy.revision,
            items,
            nextFrom: through < day(today, 30) ? day(through, 1) : null,
            href: "/coach",
          }),
        };
      }),
  );
  const range = object({
    startHour: integer(0, 22),
    endHour: integer(1, 23),
    location: optional(text(120)),
  });
  return [
    tool(
      "get_assistant_help",
      "Explain supported coach assistant actions without preparing or saving changes. Use availability for working hours, days off or date-specific hours, session-types for default-session ambiguity or session-type capability questions. General help lists current capabilities only.",
      { section: choice(["general", "availability", "session-types"]) },
      (p, a) =>
        owned(p, async (tx, coach) => {
          const request = requests.get(a);
          if (
            request &&
            (a.section === "availability" ||
              assistantAvailabilityTopic(request))
          )
            return assistantAvailabilityHelp(
              request,
              coach.locations.filter((l) => l.status === "active"),
              berlinAvailabilityDate(new Date()),
            );
          return a.section === "session-types"
            ? assistantSessionTypeHelp(
                await ownedSessionTypes(tx, p.actor),
                "ready",
              )
            : {
                state: "ready",
                data: {
                  message:
                    'I can show or change working hours, days off and date-specific hours; create, edit, archive or restore session types; manage training locations and the primary location; look up saved-pin addresses or add/edit location addresses through verified map selection and Apply; add or edit external athletes; and send, resend or revoke their invitations. For example, reply "Help me create a session type" or "Show my working hours." Which area would you like help with? Bookings, cancellations, rescheduling and voice are not available in this chat release. Nothing has been changed.',
                  href: "/coach",
                },
              };
        }),
    ),
    availability,
    listTypes,
    listLocations,
    tool(
      "get_location_addresses",
      "Look up approximate street addresses from your currently saved training-location pins. Read-only, no Apply and no label/pin changes. Use when asked for addresses or where saved venues are. Results may be approximate, missing a house number, not found or unavailable; never invent an address. Paginated, at most10 saved locations per page; supply only offset, never coordinates or foreign IDs.",
      pageProps,
      readLocationAddresses,
    ),
    listContacts,
    details,
    change(
      "availability",
      "change_availability",
      "Prepare an explicitly requested whole-hour weekly/date change. Use weeklyAction:add for additional hours, replace for a complete selected-day replacement, and null for date modes. Infer this from conversational meaning and ask if unclear. Supply only new ranges for add. Keep user-supplied context across short replies; do not require an imperative opening. Convert explicit am/pm times to 24-hour startHour/endHour. Use location:null when no location was named; never guess a saved venue. Existing bookings are retained. Multiple weekdays/dates require explicit Apply.",
      {
        mode: choice(["weekly", "unavailable", "custom", "restore"]),
        weeklyAction: optional(choice(["add", "replace"])),
        weekdays: array(integer(1, 7), 7),
        dates: array(text(10), 31),
        ranges: array(range, 4),
      },
    ),
    change(
      "session-types",
      "change_session_type",
      "Prepare session-type create/edit/archive/restore or explicit defaults. Supply null for unchanged fields; no booking or group-event mutations.",
      {
        action: choice(["create", "edit", "archive", "restore", "defaults"]),
        target: optional(text(120)),
        name: optional(text(80)),
        format: optional(choice(["private", "group"])),
        description: optional({ type: "string", maxLength: 1000 }),
        color: optional(text(7)),
        durationMinutes: optional({ type: "integer", enum: [60, 75, 90] }),
        defaultLocation: optional(text(120)),
        clearLocation: { type: "boolean" },
        bookable: optional({ type: "boolean" }),
      },
    ),
    change(
      "locations",
      "change_location_address",
      "Add a new training location from a street address, or edit an existing location’s address. Supply the user's address wording, exact saved target for update or a user-supplied name for create. Search is limited to Berlin. First returns verified address/pin choices without saving. After the user selects a choice, call this tool again carrying the original action, target, name and address (nullable missing context fields are allowed). The application verifies selected proof and prepares Review/Apply. Never invent coordinates, select a result for the user, or treat a question as a write.",
      {
        action: optional(choice(["create", "update"])),
        target: optional(text(240)),
        publicName: optional(text(240)),
        address: optional(text(160)),
      },
    ),
    change(
      "locations",
      "change_location",
      "Prepare create/update/primary/deactivation of a saved location. Never invent coordinates or a gym identity. Use existing map selection when coordinates are not confirmed.",
      {
        action: choice(["create", "update", "set-primary", "deactivate"]),
        target: optional(text(120)),
        publicName: optional(text(120)),
        label: optional(text(240)),
        gym: optional(text(120)),
        latitude: optional({ type: "number", minimum: -90, maximum: 90 }),
        longitude: optional({ type: "number", minimum: -180, maximum: 180 }),
        replacement: optional(text(120)),
      },
    ),
    change(
      "external-athletes",
      "change_external_athlete",
      "Prepare name-first contact create/edit. No account, invitation or history claim occurs. Null email means unchanged on edit; clearEmail must be explicitly requested.",
      {
        action: choice(["create", "update"]),
        target: optional(text(120)),
        matchEmail: optional(text(254)),
        name: optional(text(120)),
        email: optional(text(254)),
        clearEmail: { type: "boolean" },
      },
    ),
    change(
      "invitations",
      "change_external_invitation",
      "Prepare send/resend/revoke using the contact's saved email and exact current contact/invitation revisions. Queued is not delivered or accepted.",
      {
        action: choice(["send", "resend", "revoke"]),
        target: text(120),
        matchEmail: optional(text(254)),
      },
    ),
  ];
}
