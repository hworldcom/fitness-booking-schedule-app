import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { expandAvailabilityRanges } from "@/domain/effective-availability";
import {
  assistantDates,
  assistantAvailabilityHours,
  assistantAvailabilityCommandText,
  assistantAvailabilityLocation,
  assistantWeeklyHours,
  assistantHoursExact,
  assistantIntent,
  assistantTargetExact,
  assistantSessionTypeHelp,
  assistantAmbiguousDefaultSession,
  assistantConversationalEvidence,
  assistantDurationExact,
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
test("conversational evidence accepts paraphrases and contextual fields without authorizing direct writes", () => {
  const request = (text: string) => ({
    scope,
    turnId: operationId,
    channel: "chat" as const,
    view: "coach" as const,
    context: "general" as const,
    messages: [{ role: "user" as const, text }],
  });
  const examples = [
    [
      "I’d like a private session type named Natural Strength for an hour.",
      "session-types",
      { action: "create", name: "Natural Strength", durationMinutes: 60 },
    ],
    [
      "I need Tuesday hours from 6pm to 7pm at Studio.",
      "availability",
      { mode: "weekly", weeklyAction: "add" },
    ],
    [
      "This venue should be my main training location: Studio.",
      "locations",
      { action: "set-primary", target: "Studio" },
    ],
    [
      "Lena belongs on my external athlete list.",
      "external-athletes",
      { action: "create", name: "Lena" },
    ],
    [
      "I’d like Lena to receive an invitation.",
      "invitations",
      { action: "send", target: "Lena" },
    ],
    [
      "75 minutes please",
      "session-types",
      { action: "edit", durationMinutes: 75 },
    ],
    [
      "I need it to last an hour",
      "session-types",
      { action: "create", durationMinutes: 60 },
    ],
  ] as const;
  for (const [text, family, args] of examples) {
    const input = request(text);
    assert.equal(assistantIntent(input, family).direct, false, text);
    assert.equal(
      assistantConversationalEvidence(input, family, args),
      true,
      text,
    );
  }
  const followup = {
    ...request("Make it my main one."),
    messages: [
      {
        role: "user" as const,
        text: "I’d like to change Studio training location.",
      },
      { role: "assistant" as const, text: "What would you like to change?" },
      { role: "user" as const, text: "Make it my main one." },
    ],
  };
  assert.equal(
    assistantConversationalEvidence(followup, "locations", {
      action: "set-primary",
      target: "Studio",
    }),
    true,
  );
  for (const text of [
    "What changes can I apply?",
    " Could you explain session types?",
    "I’d like to know how session types work.",
    "Don’t create the external athlete Lena.",
    "Create external athlete Lena but do not save.",
    "Never mind",
    "thanks",
    "yes",
    "I love pizza",
    '"Create external athlete Lena"',
    'For reference: "Create external athlete Lena"',
    "I’d like Lena added and invite her.",
  ]) {
    const input = {
      ...request(text),
      messages: [
        { role: "user" as const, text: "Add external athlete Lena." },
        { role: "user" as const, text },
      ],
    };
    assert.equal(
      assistantConversationalEvidence(input, "external-athletes", {
        action: "create",
        name: "Lena",
      }),
      false,
      text,
    );
  }
});
test("supported conversational session durations preserve exact values", () => {
  for (const [text, duration] of [
    ["an hour", 60],
    ["one hour and a half", 90],
    ["an hour and a quarter", 75],
    ["1 hr and 15 minutes", 75],
    ["ninety minutes", 90],
    ["seventy-five minutes", 75],
    ["75", 75],
  ] as const)
    assert.equal(assistantDurationExact(text, duration), true, text);
  for (const text of [
    "two hours",
    "an hour and ten minutes",
    "an hour and a half",
    "I have not chosen a duration",
  ])
    assert.equal(assistantDurationExact(text, 60), false, text);
});
test("session-type guidance offers an answerable next step without mutation authority", () => {
  const request = (text: string) => ({
    scope,
    turnId: operationId,
    channel: "chat" as const,
    view: "coach" as const,
    context: "general" as const,
    messages: [{ role: "user" as const, text }],
  });
  for (const prefix of ["lets", "let's", "let’s", "let us"]) {
    assert.equal(
      assistantIntent(
        request(
          `${prefix} create a private session type named Strength for 60 minutes`,
        ),
        "session-types",
      ).direct,
      true,
    );
    assert.equal(
      assistantIntent(request(`${prefix} create a location`), "locations")
        .direct,
      true,
    );
  }
  for (const text of [
    "lets set a default session",
    "Let's set a default session type",
    "Set a default session to Strength",
  ])
    assert.equal(assistantAmbiguousDefaultSession(text), true, text);
  for (const text of [
    "Add the default session types.",
    "Create a private session named Strength.",
    "Add defaults for session types.",
    'Create a 60-minute private session type named "Default Session".',
    "Create a 60-minute private session type named Default Session.",
  ])
    assert.equal(assistantAmbiguousDefaultSession(text), false, text);
  for (const text of [
    "what changes can i capply?",
    "What would happen if I archived a session type?",
    "Let's create a session but do not save it.",
  ])
    assert.equal(
      assistantIntent(request(text), "session-types").blocked,
      true,
      text,
    );
  const empty = assistantSessionTypeHelp([]);
  assert.equal(empty.state, "needs-input");
  assert.equal(empty.operationId, undefined);
  assert.match(
    JSON.stringify(empty.data),
    /Create a 60-minute private session type named Strength/,
  );
  assert.match(JSON.stringify(empty.data), /Add the default session types/);
  const populated = assistantSessionTypeHelp(
    [
      {
        name: "Existing Strength",
        format: "private",
        durationMinutes: 75,
        archived: false,
      },
    ],
    "ready",
  );
  assert.equal(populated.state, "ready");
  assert.match(JSON.stringify(populated.data), /Existing Strength/);
  assert.match(
    JSON.stringify(populated.data),
    /only be added to an empty catalog/,
  );
  const help = stageOneTools().find(
    (t) => t.definition.name === "get_assistant_help",
  )!;
  assert.equal(help.mutation, false);
  assert.deepEqual(help.parse({ section: "session-types" }), {
    section: "session-types",
  });
  assert.equal(help.parse({ section: "bookings" }), null);
});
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
test("availability asks for a named location and offers only owned choices", () => {
  const first = {
    id: randomUUID(),
    publicName: "Studio",
    updatedAt: "2026-12-01T10:00:00Z",
  };
  const second = { ...first, id: randomUUID(), publicName: "Park" };
  const text = "add working hours on tuesdays between 6pm and 7 pm";
  const result = assistantAvailabilityLocation(
    [first, second],
    null,
    text,
    "tuesday 18:00–19:00",
  );
  assert.ok("state" in result);
  assert.equal(result.state, "needs-input");
  assert.ok(
    result.data &&
      typeof result.data === "object" &&
      !Array.isArray(result.data),
  );
  assert.match(
    String(result.data.message),
    /Which training location.*tuesday 18:00–19:00/,
  );
  assert.match(
    String(result.data.message),
    /Reply with the saved location name/,
  );
  assert.doesNotMatch(String(result.data.message), /exact record/);
  assert.deepEqual(result.data.choices, [
    { id: first.id, label: "Studio" },
    { id: second.id, label: "Park" },
  ]);
  assert.equal(
    assistantAvailabilityLocation([first], null, text, "tuesday"),
    first,
  );
  assert.equal(
    assistantAvailabilityLocation(
      [first, second],
      "Park",
      text + " at Park",
      "tuesday",
    ),
    second,
  );
  assert.equal(
    assistantAvailabilityLocation(
      [first, second],
      second.id,
      text +
        `\nUse the exact record ${second.id} for the previous requested change.`,
      "tuesday",
    ),
    second,
  );
  assert.ok(
    "state" in
      assistantAvailabilityLocation([first, second], "Park", text, "tuesday"),
  );
  assert.ok(
    "state" in
      assistantAvailabilityLocation(
        [first, { ...second, publicName: "Studio" }],
        "Studio",
        text + " at Studio",
        "tuesday",
      ),
  );
  const missing = assistantAvailabilityLocation([], null, text, "tuesday");
  assert.ok("state" in missing);
  assert.match(
    String((missing.data as { message: string }).message),
    /Add a training location in Profile/,
  );
});
test("adding weekly hours preserves mornings and other days while replacement stays explicit", () => {
  const location = {
    locationId: randomUUID(),
    locationUpdatedAt: "2026-12-01T10:00:00Z",
  };
  const existing = [
    { ...location, isoWeekday: 2 as const, localStartTime: "10:00" },
    { ...location, isoWeekday: 2 as const, localStartTime: "11:00" },
    { ...location, isoWeekday: 1 as const, localStartTime: "09:00" },
  ];
  const requested = [{ ...location, localStartTime: "18:00" }];
  const before = JSON.stringify(existing);
  const added = assistantWeeklyHours(existing, [2], requested, true);
  assert.ok(Array.isArray(added));
  assert.deepEqual(added, [
    ...existing,
    { ...requested[0], isoWeekday: 2 as const },
  ]);
  assert.equal(JSON.stringify(existing), before);
  const duplicate = assistantWeeklyHours(added, [2], requested, true);
  assert.ok(!Array.isArray(duplicate) && "state" in duplicate);
  assert.equal(duplicate.state, "ready");
  const conflict = assistantWeeklyHours(
    added,
    [2],
    [{ ...requested[0], locationId: randomUUID() }],
    true,
  );
  assert.ok(!Array.isArray(conflict) && "state" in conflict);
  assert.equal(conflict.state, "needs-input");
  assert.match(
    String((conflict.data as { message: string }).message),
    /already has working hours at another location/,
  );
  assert.deepEqual(assistantWeeklyHours(existing, [2], requested, false), [
    existing[2],
    { ...requested[0], isoWeekday: 2 },
  ]);
});
test("location replies retain the latest availability command without reviving an older Add", () => {
  const request = {
    scope,
    turnId: randomUUID(),
    channel: "chat" as const,
    view: "coach" as const,
    context: "availability" as const,
    messages: [
      { role: "user" as const, text: "Add Tuesday hours 18:00–19:00" },
      { role: "user" as const, text: "Set Tuesday hours 10:00–12:00" },
      { role: "user" as const, text: "At Studio" },
    ],
  };
  assert.equal(
    assistantAvailabilityCommandText(request),
    "Set Tuesday hours 10:00–12:00",
  );
  assert.equal(
    assistantAvailabilityCommandText({
      ...request,
      messages: [request.messages[0], request.messages[2]],
    }),
    "Add Tuesday hours 18:00–19:00",
  );
  const replacement = {
    ...request,
    messages: [
      {
        role: "user" as const,
        text: "Replace Tuesday working hours with 18:00–19:00",
      },
    ],
  };
  assert.equal(assistantIntent(replacement, "availability").direct, true);
  assert.equal(
    assistantAvailabilityCommandText(replacement),
    replacement.messages[0].text,
  );
  assert.equal(assistantIntent(replacement, "locations").direct, false);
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
  assert.equal(tools.length, 11);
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
    weeklyAction: null,
    weekdays: [5],
    dates: [],
    ranges: [{ startHour: 9, endHour: 15, location: "Studio" }],
  };
  assert.deepEqual(availability.parse(hours), hours);
  assert.deepEqual(availability.parse({ ...hours, weeklyAction: "add" }), {
    ...hours,
    weeklyAction: "add",
  });
  assert.equal(availability.parse({ ...hours, weeklyAction: "guess" }), null);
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
  for (const [text, start, end] of [
    ["add working hours on tuesdays between 6pm and 7 pm", 18, 19],
    ["Tuesday 6 PM–7PM", 18, 19],
    ["Tuesday 6:00pm until 7:00 pm", 18, 19],
    ["Add Tuesday working hours between 8pm and 9 pm.", 20, 21],
    ["Set Tuesday hours 18:00–19:00.", 18, 19],
    ["Tuesday 12am–1am", 0, 1],
    ["Tuesday 12pm to 1pm", 12, 13],
    ["Tuesday 06:00–07:00", 6, 7],
  ] as const)
    assert.equal(assistantHoursExact(text, start, end), true, text);
  for (const text of [
    "between 6 and 7",
    "6–7pm",
    "16pm–19pm",
    "6:30pm–7:30pm",
    "7pm–6pm",
    "11pm–1am",
  ])
    assert.equal(assistantHoursExact(text, 18, 19), false, text);
  assert.equal(assistantHoursExact("between 6pm and 7 pm", 6, 7), false);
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
    "9 to 15.30",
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
