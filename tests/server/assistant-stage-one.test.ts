import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { expandAvailabilityRanges } from "@/domain/effective-availability";
import {
  assistantDates,
  assistantAvailabilityHours,
  assistantHoursExact,
  assistantIntent,
  assistantTargetExact,
  stageOneTools,
} from "@/server/assistant/stage-one";
import { assistantCommandHttp } from "@/server/assistant/command-http";
import {
  AssistantError,
  type AssistantPrincipal,
} from "@/server/assistant/contracts";
const scope = "a".repeat(64),
  operationId = randomUUID(),
  principal: AssistantPrincipal = {
    scope,
    actor: {
      authUserId: randomUUID(),
      profileId: randomUUID(),
      runId: randomUUID(),
      runRole: "member",
    },
  };
test("availability reads expose full ranges for each location without bridging breaks", () => {
  const first = randomUUID(),
    second = randomUUID();
  const venue = {
    locationId: first,
    locationUpdatedAt: "2026-10-16T10:00:00Z",
  };
  const hours = expandAvailabilityRanges([
    { ...venue, startTime: "09:00", endTime: "12:00" },
    { ...venue, startTime: "14:00", endTime: "15:00" },
    { ...venue, locationId: second, startTime: "15:00", endTime: "17:00" },
  ]);
  assert.deepEqual(
    assistantAvailabilityHours(hours, [
      { id: first, publicName: "Studio" },
      { id: second, publicName: "Park" },
    ]),
    [
      { location: "Studio", hours: ["09:00–12:00", "14:00–15:00"] },
      { location: "Park", hours: ["15:00–17:00"] },
    ],
  );
  assert.deepEqual(
    assistantAvailabilityHours([], [{ id: first, publicName: "Studio" }]),
    [],
  );
  assert.deepEqual(
    assistantAvailabilityHours([{ ...venue, localStartTime: "22:00" }], []),
    [{ location: "Unavailable venue", hours: ["22:00–23:00"] }],
  );
});
test("Stage 1 registry is bounded, strict and excludes later-stage authority", () => {
  const one = { id: randomUUID(), name: "Lena", email: "one@example.invalid" };
  const two = { id: randomUUID(), name: "Lena", email: "two@example.invalid" };
  const label = (row: typeof one) => row.name;
  assert.equal(
    assistantTargetExact(
      `Rename external athlete Lena to Lee.\nUse exact record ${one.id} for the previous requested change.`,
      one,
      [one, two],
      label,
    ),
    true,
  );
  for (const text of [
    `Rename external athlete Lena to ${one.id}.`,
    "Update external athlete Lena email to one@example.invalid.",
  ]) {
    assert.equal(
      assistantTargetExact(text, one, [one, two], label),
      false,
      text,
    );
  }
  assert.equal(
    assistantTargetExact(
      "Rename external athlete Lena to Lee.",
      one,
      [one, two],
      label,
    ),
    false,
  );
  assert.equal(
    assistantTargetExact(
      `Rename external athlete Lena ${one.id} to Lee.`,
      one,
      [one, two],
      label,
    ),
    true,
  );
  assert.equal(
    assistantTargetExact(
      "Rename external athlete Lena one@example.invalid to Lee.",
      one,
      [one, two],
      label,
    ),
    true,
  );
  assert.equal(
    assistantTargetExact(
      "Rename external athlete Lena one@example.invalid.evil to Lee.",
      one,
      [one, two],
      label,
    ),
    false,
  );
  assert.equal(
    assistantTargetExact(
      "Rename external athlete Lena one@example.invalid to Lee.",
      one,
      [one, { ...two, email: one.email.toUpperCase() }],
      label,
    ),
    false,
  );
  const intent = (text: string) =>
    assistantIntent(
      {
        scope,
        turnId: randomUUID(),
        channel: "chat",
        view: "coach",
        context: "locations",
        messages: [{ role: "user", text }],
      },
      "locations",
    );
  assert.equal(intent('Create location "Draft Venue" at Berlin.').direct, true);
  for (const text of [
    'What if I create location "Draft Venue"?',
    'Do not create location "Draft Venue".',
    'Create location "Draft Venue" but do not save it.',
    'Draft a location named "Berlin".',
  ]) {
    assert.equal(intent(text).blocked, true, text);
  }
  const tools = stageOneTools();
  assert.equal(tools.length, 10);
  assert.equal(tools.filter((t) => t.mutation).length, 5);
  assert.ok(
    tools.every(
      (t) =>
        !/(booking|cancellation|reschedule|group_event|message|account|profile_update)/.test(
          t.definition.name,
        ),
    ),
  );
  for (const tool of tools) {
    assert.equal(tool.definition.parameters.additionalProperties, false);
    assert.equal(tool.parse({}), null);
    assert.equal(tool.parse({ actorId: randomUUID() }), null);
    if (tool.mutation) {
      assert.equal(typeof tool.bind, "function");
      assert.equal(typeof tool.recover, "function");
    }
  }
  const contact = tools.find(
    (t) => t.definition.name === "change_external_athlete",
  )!;
  const input = {
    action: "create",
    target: null,
    matchEmail: null,
    name: "Lena",
    email: null,
    clearEmail: false,
  };
  assert.deepEqual(contact.parse(input), input);
  for (const patch of [
    { profileId: randomUUID() },
    { operationId: randomUUID() },
    { action: "delete" },
    { name: [] },
    { clearEmail: "true" },
    { name: "x".repeat(121) },
  ])
    assert.equal(contact.parse({ ...input, ...patch }), null);
  const availability = tools.find(
    (t) => t.definition.name === "change_availability",
  )!;
  const hours = {
    mode: "weekly",
    weekdays: [5],
    dates: [],
    ranges: [{ startHour: 9, endHour: 15, location: "Studio" }],
  };
  assert.deepEqual(availability.parse(hours), hours);
  assert.equal(
    availability.parse({
      ...hours,
      ranges: [{ startHour: 9.5, endHour: 15, location: "Studio" }],
    }),
    null,
  );
  assert.equal(availability.parse({ ...hours, weekdays: [8] }), null);
  assert.equal(
    availability.parse({ ...hours, dates: Array(32).fill("2026-12-01") }),
    null,
  );
});
test("Berlin date resolution preserves calendar days through DST and bounded date batches", () => {
  assert.equal(
    assistantHoursExact("Monday 09:00–15:00 at Studio", 9, 15),
    true,
  );
  assert.equal(assistantHoursExact("Monday 9 to 15", 9, 15), true);
  for (const text of [
    "9:30–15:30",
    "15 to 9",
    "9 to 15:30",
    "9 to 15 pm",
    "19 to 15",
    "9.5 to 15",
  ]) {
    assert.equal(assistantHoursExact(text, 9, 15), false, text);
  }
  assert.deepEqual(assistantDates("I am off next Tuesday", "2026-11-29"), [
    "2026-12-01",
  ]);
  assert.deepEqual(assistantDates("Off next Tuesday", "2026-12-01"), [
    "2026-12-08",
  ]);
  assert.deepEqual(assistantDates("Off tomorrow", "2026-03-28"), [
    "2026-03-29",
  ]);
  assert.deepEqual(assistantDates("Off tomorrow", "2026-10-24"), [
    "2026-10-25",
  ]);
  assert.deepEqual(
    assistantDates("Take 2026-12-01 through 2026-12-03 off", "2026-11-29"),
    ["2026-12-01", "2026-12-02", "2026-12-03"],
  );
  assert.equal(
    assistantDates("Take 2026-12-01 to 2027-02-01 off", "2026-11-29"),
    null,
  );
  assert.equal(assistantDates("Some future day", "2026-11-29"), null);
});
test("command API verifies current identity and never needs provider admission for recovery", async () => {
  const calls: string[] = [],
    saved = {
      state: "committed" as const,
      operationId,
      target: "fixture",
      revision: 1,
    };
  const authorize = async (expected?: string) => {
    assert.equal(expected, scope);
    return principal;
  };
  const command: Parameters<typeof assistantCommandHttp>[3] = async (
    p,
    mode,
    operation,
  ) => {
    assert.equal(p, principal);
    calls.push(mode);
    assert.equal(operation, mode === "pending" ? null : operationId);
    return saved;
  };
  const post = (
    action: string,
    patch: object = {},
    origin = "http://localhost:3100",
  ) =>
    new Request("http://localhost:3100/api/assistant/commands", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ scope, operationId, action, ...patch }),
    });
  let effects = 0;
  for (const action of ["verify", "apply", "ack", "discard"]) {
    const response = await assistantCommandHttp(
      post(action),
      "http://localhost:3100",
      authorize,
      command,
      async () => {
        effects++;
      },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), saved);
    assert.match(response.headers.get("cache-control")!, /no-store/);
  }
  assert.deepEqual(calls, ["verify", "execute", "ack", "discard"]);
  assert.equal(effects, 1);
  const read = await assistantCommandHttp(
    new Request("http://localhost:3100/api/assistant/commands?scope=" + scope),
    "http://localhost:3100",
    authorize,
    command,
  );
  assert.deepEqual(await read.json(), {
    state: "ready",
    scope,
    pending: saved,
  });
  const before = calls.length;
  for (const request of [
    new Request(
      "http://localhost:3100/api/assistant/commands?scope=" +
        scope +
        "&scope=" +
        scope,
    ),
    post("apply", {}, "https://other.test"),
    post("apply", { profileId: randomUUID() }),
    post("delete"),
    post("apply", { operationId: "bad" }),
    post("apply", { padding: "x".repeat(5000) }),
  ])
    assert.equal(
      (
        await assistantCommandHttp(
          request,
          "http://localhost:3100",
          authorize,
          command,
        )
      ).status,
      400,
    );
  assert.equal(calls.length, before);
  assert.equal(
    (
      await assistantCommandHttp(
        post("verify"),
        "http://localhost:3100",
        async () => {
          throw new AssistantError("denied");
        },
        command,
      )
    ).status,
    403,
  );
});
test("post-commit refresh failures preserve the verified outcome; missing/failed reads do not invent success", async () => {
  const request = () =>
    new Request("http://localhost:3100/api/assistant/commands", {
      method: "POST",
      headers: {
        origin: "http://localhost:3100",
        "content-type": "application/json",
      },
      body: JSON.stringify({ scope, operationId, action: "apply" }),
    });
  const saved = {
    state: "committed" as const,
    operationId,
    target: "fixture",
    revision: 1,
  };
  const response = await assistantCommandHttp(
    request(),
    "http://localhost:3100",
    async () => principal,
    async () => saved,
    async () => {
      throw Error("refresh failed");
    },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), saved);
  assert.equal(response.headers.get("x-movx-assistant-refresh"), "unavailable");
  const unknown = await assistantCommandHttp(
    request(),
    "http://localhost:3100",
    async () => principal,
    async () => null,
  );
  assert.deepEqual(await unknown.json(), { state: "unknown", operationId });
  const failed = await assistantCommandHttp(
    request(),
    "http://localhost:3100",
    async () => principal,
    async () => {
      throw Error("private database detail");
    },
  );
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { state: "unavailable" });
});
