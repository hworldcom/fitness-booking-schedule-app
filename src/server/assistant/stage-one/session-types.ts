import "server-only";
import type { AssistantToolResult } from "@/domain/assistant";
import { parseSessionTypeCommand } from "@/domain/session-types";
import { ownedSessionTypes } from "@/server/db/coaches/session-type-repository";
import {
  type Plan,
  needs,
  resolve,
  isResult,
  assistantDurationExact,
  mentioned,
  named,
  assistantTargetExact,
  nameExact,
} from "./intent";
import type { PreparationContext } from "./preparation";

export async function prepareSessionType({
  tx,
  principal,
  family,
  args,
  operation,
  intent,
  active,
  plan,
  clarify,
  selected,
}: PreparationContext): Promise<Plan | AssistantToolResult> {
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
    return needs("Choose a default location or clear it, rather than both.");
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
    action === "create" ? null : resolve(types, args.target, (row) => row.name);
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
    if (intent.direct && !new RegExp(`\\b${action}\\b`, "i").test(intent.all))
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
    if (!/\b(?:clear|remove|no)\b.*\b(?:location|venue)\b/i.test(intent.all))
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
      (args.name !== null && !nameExact(intent.latest, args.name, family)) ||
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
