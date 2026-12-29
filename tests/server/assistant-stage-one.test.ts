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
  assistantAvailabilityFollowupEvidence,
  assistantAvailabilityFollowupLocation,
  assistantAvailabilityTopic,
  assistantAvailabilityScope,
  assistantAvailabilityHelp,
  assistantLocationAddressPage,
  assistantLocationAddressTopic,
  assistantLocationAddressFollowupEvidence,
} from "@/server/assistant/stage-one/intent";
import { stageOneTools } from "@/server/assistant/stage-one";
import { createAddressChoiceProof } from "@/server/assistant/location-address-choice";
import {
  assistantCommandHttp,
  assistantPendingHttp,
} from "@/server/assistant/command-http";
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
test("one-off availability stays in its topic and resolves calendar dates independently of model arguments", () => {
  const request = (text: string) => ({
    scope,
    turnId: operationId,
    channel: "chat" as const,
    view: "coach" as const,
    context: "general" as const,
    messages: [{ role: "user" as const, text }],
  });
  const message = (result: ReturnType<typeof assistantAvailabilityHelp>) => {
    const body = result.data;
    assert.ok(body && typeof body === "object" && !Array.isArray(body));
    return String(body.message);
  };
  const text =
    "lets set my working hours for friday next week from 3pm until 6pm. but only that particular week";
  const input = request(text);
  assert.equal(assistantAvailabilityTopic(input), true);
  assert.deepEqual(assistantAvailabilityScope(input, "2026-12-03"), [
    "2026-12-11",
  ]);
  assert.deepEqual(assistantDates("Friday 2026-12-11", "2026-12-03"), [
    "2026-12-11",
  ]);
  assert.deepEqual(assistantDates("Friday next week", "2026-12-31"), [
    "2027-01-08",
  ]);
  assert.deepEqual(assistantDates("Friday next week", "2026-03-27"), [
    "2026-04-03",
  ]);
  for (const recurring of [
    "Set working hours every Friday from 3pm to 6pm",
    "Set weekly working hours on Fridays",
    "Set working hours each Friday from next week onwards",
  ])
    assert.equal(
      assistantAvailabilityScope(request(recurring), "2026-12-03"),
      null,
      recurring,
    );
  const first = {
    id: randomUUID(),
    publicName: "Fictional pilot location",
    updatedAt: "2026-12-03T12:00:00Z",
  };
  const second = { ...first, id: randomUUID(), publicName: "Pilot Annex" };
  const help = assistantAvailabilityHelp(input, [first, second], "2026-12-03");
  assert.equal(help.state, "needs-input");
  assert.equal(help.operationId, undefined);
  assert.match(
    message(help),
    /Which training location.*2026-12-11 15:00–18:00/,
  );
  assert.doesNotMatch(message(help), /session type|catalog/);
  const followup = {
    ...input,
    messages: [
      ...input.messages,
      { role: "assistant" as const, text: "Here is the session-type catalog." },
      {
        role: "user" as const,
        text: "i just want you to set my working hours just for friday next week",
      },
    ],
  };
  assert.equal(assistantAvailabilityTopic(followup), true);
  assert.deepEqual(assistantAvailabilityScope(followup, "2026-12-03"), [
    "2026-12-11",
  ]);
  assert.match(
    message(assistantAvailabilityHelp(followup, [first, second], "2026-12-03")),
    /2026-12-11 15:00–18:00/,
  );
  const switched = {
    ...followup,
    messages: [
      ...followup.messages,
      { role: "user" as const, text: "Now show my session types." },
    ],
  };
  assert.equal(assistantAvailabilityTopic(switched), false);
  assert.equal(
    assistantAvailabilityTopic(
      request('Create session type named "Working hours".'),
    ),
    false,
  );
  assert.equal(
    assistantAvailabilityTopic(
      request("Create session type named Working hours."),
    ),
    false,
  );
  assert.equal(
    assistantAvailabilityTopic({
      ...input,
      messages: [
        ...input.messages,
        { role: "user" as const, text: "Show my locations." },
      ],
    }),
    false,
  );
  const named = {
    ...input,
    messages: [
      ...input.messages,
      {
        role: "user" as const,
        text: "Use Fictional pilot location for that change.",
      },
    ],
  };
  const namedHelp = assistantAvailabilityHelp(
    named,
    [first, second],
    "2026-12-03",
  );
  assert.equal(namedHelp.operationId, undefined);
  assert.match(
    message(namedHelp),
    /2026-12-11 15:00–18:00 at Fictional pilot location/,
  );
  assert.doesNotMatch(message(namedHelp), new RegExp(first.id));
});
test("address results page long Unicode labels without exceeding the shared tool-result bound", () => {
  const items = Array.from({ length: 10 }, (_, i) => ({
    id: randomUUID(),
    name: "場".repeat(240),
    label: "地".repeat(240),
    status: "active",
    primary: i === 0,
    addressStatus: "approximate",
    address: "街".repeat(400),
    houseNumberAvailable: false,
    message: "場".repeat(240) + " — approximate address: " + "街".repeat(400),
  }));
  const result = assistantLocationAddressPage(items, 0, 10);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 8192);
  const body = result.data;
  assert.ok(body && typeof body === "object" && !Array.isArray(body));
  assert.ok(
    Array.isArray(body.items) &&
      body.items.length > 0 &&
      body.items.length < 10,
  );
  assert.equal(body.nextOffset, body.items.length);
  const tool = stageOneTools().find(
    (t) => t.definition.name === "get_location_addresses",
  )!;
  assert.equal(tool.mutation, false);
  assert.deepEqual(tool.parse({ offset: 0 }), { offset: 0 });
  for (const extras of [
    { latitude: 52, longitude: 13 },
    { actorId: randomUUID() },
    { target: randomUUID() },
    { url: "https://example.com" },
  ])
    assert.equal(tool.parse({ offset: 0, ...extras }), null);
});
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
test("typed owned location replies retain a verified availability request even when the model uses its UUID", () => {
  const location = { id: randomUUID(), publicName: "Fictional pilot location" };
  const annex = { id: randomUUID(), publicName: "Pilot Annex" };
  const request = {
    scope,
    turnId: operationId,
    channel: "chat" as const,
    view: "coach" as const,
    context: "general" as const,
    messages: [
      {
        role: "user" as const,
        text: "ok lets change tuesday hours to 2pm until 6 pm",
      },
      {
        role: "assistant" as const,
        text: "Which training location should I use for tuesday 14:00–18:00 (Europe/Berlin)?\nFictional pilot location\nPilot Annex",
      },
      {
        role: "user" as const,
        text: "Use Fictional pilot location for that change.",
      },
    ],
  };
  const args = {
    mode: "weekly",
    weeklyAction: "replace",
    weekdays: [2],
    dates: [],
    ranges: [{ startHour: 14, endHour: 18, location: location.id }],
  };
  assert.equal(
    assistantConversationalEvidence(request, "availability", args),
    false,
  );
  assert.equal(
    assistantAvailabilityFollowupEvidence(request, args, [location, annex]),
    true,
  );
  for (const proposed of [location.id, annex.id, null]) {
    assert.equal(
      assistantAvailabilityFollowupLocation(
        request,
        { ...args, ranges: [{ ...args.ranges[0], location: proposed }] },
        [location, annex],
      )?.id,
      location.id,
    );
  }
  assert.equal(
    assistantAvailabilityFollowupLocation(request, args, [
      location,
      { ...annex, publicName: location.publicName },
    ]),
    undefined,
  );
  assert.equal(
    assistantAvailabilityCommandText(request),
    request.messages[0].text,
  );
  assert.equal(
    assistantAvailabilityFollowupEvidence(request, args, [annex]),
    false,
  );
  assert.equal(
    assistantAvailabilityFollowupEvidence(
      request,
      {
        ...args,
        ranges: [{ startHour: 9, endHour: 12, location: location.id }],
      },
      [location],
    ),
    false,
  );
  for (const text of [
    "Don’t use Fictional pilot location.",
    "What is Fictional pilot location?",
    "Thanks",
    "Use a foreign venue for that change.",
  ])
    assert.equal(
      assistantAvailabilityFollowupEvidence(
        {
          ...request,
          messages: [...request.messages.slice(0, -1), { role: "user", text }],
        },
        args,
        [location, annex],
      ),
      false,
      text,
    );
  assert.equal(
    assistantAvailabilityFollowupEvidence(
      {
        ...request,
        messages: [
          request.messages[0],
          { role: "user", text: "Create external athlete Lena." },
          request.messages[1],
          request.messages[2],
        ],
      },
      args,
      [location],
    ),
    false,
  );
  assert.equal(
    assistantAvailabilityFollowupEvidence(
      {
        ...request,
        messages: [
          { role: "user", text: "Show my working hours." },
          request.messages[1],
          request.messages[2],
        ],
      },
      args,
      [location],
    ),
    false,
  );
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
  assert.equal(tools.length, 13);
  assert.equal(tools.filter((t) => t.mutation).length, 6);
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
  const addressTool = tools.find(
    (t) => t.definition.name === "change_location_address",
  )!;
  const addressArgs = {
    action: "create",
    target: null,
    publicName: "Studio",
    address: "Spandauer Straße 4",
  };
  assert.deepEqual(addressTool.parse(addressArgs), addressArgs);
  for (const extra of [
    { latitude: 52.52, longitude: 13.41 },
    { addressProof: "unselected" },
    { actorId: randomUUID() },
    { locationSource: "manual" },
  ])
    assert.equal(addressTool.parse({ ...addressArgs, ...extra }), null);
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

test("a typed owned name answers the address target question even when model arguments use its UUID", () => {
  const target = { id: randomUUID(), publicName: "Pilot Annex" };
  const input = {
    scope,
    turnId: randomUUID(),
    channel: "chat" as const,
    view: "coach" as const,
    context: "locations" as const,
    messages: [
      {
        role: "user" as const,
        text: "Change the address to Spandauer Straße 4, Berlin.",
      },
      {
        role: "assistant" as const,
        text: "Which saved training location’s address should I change? Choose its name below or tell me the saved name.",
      },
      { role: "user" as const, text: "Use Pilot Annex for that change." },
    ],
  };
  assert.equal(
    assistantLocationAddressFollowupEvidence(input, target, [target]),
    true,
  );
  assert.equal(
    assistantLocationAddressFollowupEvidence(input, target, []),
    false,
  );
  for (const text of [
    "Don't use Pilot Annex.",
    "What is Pilot Annex?",
    "Create a session type named Pilot Annex.",
  ])
    assert.equal(
      assistantLocationAddressFollowupEvidence(
        {
          ...input,
          messages: [...input.messages.slice(0, -1), { role: "user", text }],
        },
        target,
        [target],
      ),
      false,
    );
});

test("new address intent fences old availability help, including repeated venue replies", () => {
  const messages = [
    {
      role: "user" as const,
      text: "Set Friday working hours from 12pm until 2pm.",
    },
    {
      role: "assistant" as const,
      text: "Which training location should I use for 12:00–14:00 (Europe/Berlin)?",
    },
    {
      role: "user" as const,
      text: "Change Pilot Annex’s address to linienstrasse 1, Berlin.",
    },
    {
      role: "assistant" as const,
      text: "Choose the matching address for Pilot Annex.",
    },
    { role: "user" as const, text: "Use Pilot Annex for that change." },
    {
      role: "assistant" as const,
      text: "Which training location should I use for 12:00–14:00 (Europe/Berlin)?",
    },
    {
      role: "user" as const,
      text: "Use Fictional pilot location for that change.",
    },
  ];
  const input = {
    scope,
    turnId: operationId,
    channel: "chat" as const,
    view: "coach" as const,
    context: "general" as const,
    messages,
  };
  assert.equal(assistantLocationAddressTopic(input), true);
  assert.equal(assistantAvailabilityTopic(input), false);
  const guidance = assistantAvailabilityHelp(input, [], "2026-12-04");
  assert.ok(
    guidance.data &&
      typeof guidance.data === "object" &&
      !Array.isArray(guidance.data),
  );
  assert.match(String(guidance.data.message), /location address/);
  assert.doesNotMatch(
    String(guidance.data.message),
    /12:00|14:00|Which training location/,
  );
  for (const text of [
    "Set Tuesday working hours from 2pm to 6pm.",
    "Change external athlete email address.",
    "Create a new session type.",
  ]) {
    assert.equal(
      assistantLocationAddressTopic({
        ...input,
        messages: [...messages, { role: "user", text }],
      }),
      false,
    );
  }
});
test("only the exact address-choice reply claims stable neutral continuation, without granting proof authority", () => {
  const key = process.env.MOVX_ASSISTANT_SCOPE_KEY;
  process.env.MOVX_ASSISTANT_SCOPE_KEY = Buffer.alloc(32, 5).toString("base64");
  try {
    const input = {
      scope,
      turnId: operationId,
      channel: "chat" as const,
      view: "coach" as const,
      context: "general" as const,
      messages: [] as { role: "user"; text: string }[],
    };
    const tool = stageOneTools().find(
      (t) => t.definition.name === "change_location_address",
    )!;
    for (const action of ["create", "update"] as const) {
      const { choice, proof } = createAddressChoiceProof().issue(
        {
          action,
          target: action === "update" ? randomUUID() : null,
          revision: action === "update" ? "2026-12-04T10:00:00.123456Z" : null,
          name: "Pilot Annex",
          query: "linienstrasse 1, Berlin",
          intentHash: "a".repeat(64),
          label: "Linienstraße 1, Berlin",
          latitude: 52.527473,
          longitude: 13.412312,
        },
        principal,
      );
      const text = `Use the exact record ${choice.id} for the previous requested change.\nVerified address choice: ${proof}`;
      const continuation = tool.continuation!(
        { ...input, messages: [{ role: "user", text }] },
        principal,
      );
      assert.deepEqual(continuation, {
        action: null,
        target: null,
        publicName: null,
        address: null,
      });
      assert.deepEqual(
        tool.continuation!(
          { ...input, messages: [{ role: "user", text }] },
          { ...principal, scope: "b".repeat(64) },
        ),
        { action: null, target: null, publicName: null, address: null },
      );
      for (const reply of [
        "Use Linienstraße 1 for that change.",
        `Use the exact record ${choice.id} for the previous requested change.`,
        "Show my working hours.",
        text + " and change my hours",
      ]) {
        assert.equal(
          tool.continuation!(
            { ...input, messages: [{ role: "user", text: reply }] },
            principal,
          ),
          null,
        );
      }
    }
  } finally {
    if (key === undefined) delete process.env.MOVX_ASSISTANT_SCOPE_KEY;
    else process.env.MOVX_ASSISTANT_SCOPE_KEY = key;
  }
});

test("pending GET has a single scoped read port and never invokes a mutation path", async () => {
  const read = new Request(
    "http://localhost:3217/api/assistant/commands?scope=" + scope,
  );
  let calls = 0;
  const value = {
    state: "needs-input" as const,
    operationId,
    data: { message: "Review existing change." },
  };
  const response = await assistantPendingHttp(read, async (expected) => {
    calls++;
    assert.equal(expected, scope);
    return { scope, pending: value };
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    state: "ready",
    scope,
    pending: value,
  });
  assert.equal(calls, 1);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  for (const query of [
    "scope=bad",
    "scope=" + scope + "&extra=1",
    "scope=" + scope + "&scope=" + scope,
  ]) {
    const result = await assistantPendingHttp(
      new Request("http://localhost:3217/api/assistant/commands?" + query),
      async () => {
        assert.fail("invalid request reached recovery");
      },
    );
    assert.equal(result.status, 400);
  }
  for (const code of ["denied", "unavailable", "unknown"] as const) {
    const r = await assistantPendingHttp(read, async () => {
      throw new AssistantError(code);
    });
    assert.equal(r.status, code === "denied" ? 403 : 503);
    assert.equal("pending" in (await r.json()), false);
  }
  const foreign = await assistantPendingHttp(read, async () => ({
    scope: "b".repeat(64),
    pending: null,
  }));
  assert.equal(foreign.status, 403);
  const missing = await assistantPendingHttp(read, async () => ({
    scope,
    pending: undefined as never,
  }));
  assert.equal(missing.status, 503);
});
test("pending GET tolerates a slow read beyond the previous15s boundary but remains cancellable", async () => {
  let resolve!: (v: { scope: string; pending: null }) => void;
  const c = new AbortController(),
    request = new Request(
      "http://localhost:3217/api/assistant/commands?scope=" + scope,
      { signal: c.signal },
    );
  const pending = assistantPendingHttp(
    request,
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  c.abort();
  resolve({ scope, pending: null });
  assert.equal((await pending).status, 503);
  const result = await assistantPendingHttp(
    new Request("http://localhost:3217/api/assistant/commands?scope=" + scope),
    async () => {
      await new Promise((r) => setTimeout(r, 15500));
      return { scope, pending: null };
    },
  );
  assert.equal(result.status, 200);
});
