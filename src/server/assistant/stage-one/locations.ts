import "server-only";
import type { AssistantToolResult } from "@/domain/assistant";
import { activeCoachGymOptions } from "@/server/db/coaches/repository";
import {
  type Plan,
  needs,
  resolve,
  isResult,
  mentioned,
  named,
  assistantTargetExact,
  nameExact,
} from "./intent";
import type { PreparationContext } from "./preparation";

export async function prepareLocation({
  tx,
  principal,
  coach,
  family,
  args,
  intent,
  active,
  plan,
  clarify,
  selected,
}: PreparationContext): Promise<Plan | AssistantToolResult> {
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
        !named(intent.latest, target!) || !/primary|main/i.test(intent.latest),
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
    if (!assistantTargetExact(intent.all, gym, gyms, (row) => row.name, false))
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
  if (!gymId && (!name || !label || latitude === null || longitude === null))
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
