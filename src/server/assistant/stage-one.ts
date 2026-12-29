import "server-only";
import { COACH_ASSISTANT_HELP } from "@/assistant/capabilities";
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
  isAvailabilityDate,
  type AvailabilityHour,
} from "@/domain/effective-availability";
import { sessionUuid } from "@/domain/session-types";
import type { CoachProjection } from "@/domain/coaches";
import { withAuthorizedActor } from "@/server/authorization/service";
import {
  currentActorProjection,
  type ActorDatabaseTransaction,
} from "@/server/db/authorization/repository";
import { currentOwnedCoachProfileRecord } from "@/server/db/coaches/repository";
import { ownedEffectiveAvailabilityRecord } from "@/server/db/coaches/effective-availability-repository";
import { ownedSessionTypes } from "@/server/db/coaches/session-type-repository";
import {
  externalClientDetail,
  externalClientsPage,
} from "@/server/db/external-clients/repository";
import {
  AssistantError,
  type AssistantPrincipal,
  type AssistantTool,
} from "./contracts";
import {
  type Args,
  type Family,
  type Plan,
  day,
  needs,
  data,
  same,
  resolve,
  isResult,
  assistantIntent,
  assistantConversationalEvidence,
  assistantAvailabilityFollowupEvidence,
  assistantFamilyGuidance,
  assistantSessionTypeHelp,
  assistantAmbiguousDefaultSession,
  mentioned,
  assistantTargetExact,
  assistantAvailabilityHours,
  weekdays,
  assistantLocationAddressTopic,
  assistantAvailabilityTopic,
  assistantAvailabilityHelp,
  assistantRequestsLocationAddress,
  assistantLocationAddressFollowupEvidence,
  assistantLocationAddressPage,
} from "./stage-one/intent";
import { prepareAvailability } from "./stage-one/availability";
import { prepareSessionType } from "./stage-one/session-types";
import { prepareLocation } from "./stage-one/locations";
import { prepareClientOrInvitation, contacts } from "./stage-one/clients";
import { preparationContext } from "./stage-one/preparation";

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
async function owned<T>(
  principal: AssistantPrincipal,
  work: (tx: ActorDatabaseTransaction, coach: CoachProjection) => Promise<T>,
): Promise<T> {
  if (principal.workspace === "athlete") throw new AssistantError("denied");
  const result = await withAuthorizedActor(
    async (tx, actor) => {
      if (
        Object.entries(principal.actor).some(
          ([k, v]) => actor[k as keyof typeof actor] !== v,
        )
      )
        throw new AssistantError("denied");
      const projection = await currentActorProjection(tx, actor);
      if (!["approved", "demo"].includes(projection.coachAccess.status))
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
  if (principal.workspace === "athlete") throw new AssistantError("denied");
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

    const context = preparationContext({
      tx,
      principal,
      coach,
      family,
      args,
      request,
      operation,
      intent,
      active,
    });
    switch (family) {
      case "availability":
        return prepareAvailability(context);
      case "session-types":
        return prepareSessionType(context);
      case "locations":
        return prepareLocation(context);
      case "external-athletes":
      case "invitations":
        return prepareClientOrInvitation(context);
    }
  });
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
                  message: COACH_ASSISTANT_HELP,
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
