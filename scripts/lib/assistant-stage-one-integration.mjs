// MOV-304: real isolated Auth/API/canonical SQL, with only provider selection mocked.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { writeFile } from "node:fs/promises";
import { expect } from "@playwright/test";

export async function rehearseAssistantStageOne({
  base,
  database,
  coach,
  athlete,
  stranger,
  pass,
  fixture,
  output,
}) {
  const outcomes = [];
  const control = async (body) => {
    const response = await coach.context.request.post(
      base + "/api/qa-assistant",
      { headers: { "x-qa-assistant": fixture.controlSecret }, data: body },
    );
    assert.equal(response.status(), 200);
    return response.json();
  };
  await control({ profile: coach.profileId });
  await database`select app.set_premium_ai_access(${coach.profileId}::uuid,${coach.runId}::uuid,${coach.authId}::uuid,${randomUUID()}::uuid,0,true,'Disposable Stage 1 assistant pilot','MOV-304 fixture only')`;
  const readiness = await (
    await coach.context.request.get(base + "/api/assistant")
  ).json();
  assert.equal(readiness.state, "ready");
  const scope = readiness.scope;
  const authCount = (await database`select count(*)::int n from auth.users`)[0]
    .n;
  const act = async (action, operationId, person = coach, origin = base) => {
    const response = await person.context.request.post(
      base + "/api/assistant/commands",
      { headers: { origin }, data: { scope, operationId, action } },
    );
    return { status: response.status(), value: await response.json() };
  };
  const pending = async () => {
    const response = await coach.context.request.get(
      base + "/api/assistant/commands?scope=" + scope,
    );
    assert.equal(response.status(), 200);
    return (await response.json()).pending;
  };
  async function invoke(
    name,
    args,
    text,
    {
      apply = true,
      expected = "committed",
      channel = "chat",
      history = [],
    } = {},
  ) {
    await control({ tool: { name, args } });
    const response = await coach.context.request.post(base + "/api/assistant", {
      headers: { origin: base },
      data: {
        scope,
        turnId: randomUUID(),
        channel,
        view: "coach",
        context: "general",
        messages: [...history, { role: "user", text }],
      },
    });
    assert.equal(response.status(), 200, await response.text());
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const result = events.find((event) => event.type === "tool")?.result;
    assert.ok(result, JSON.stringify(events));
    assert.equal(events.at(-1).type, "done", JSON.stringify(events));
    if (name.startsWith("change_") && apply && expected === "committed") {
      assert.ok(result.operationId, JSON.stringify({ name, result }));
    }
    if (result.operationId && result.state === "needs-input") {
      assert.equal((await pending()).operationId, result.operationId);
      if (apply) {
        const saved = await act("apply", result.operationId);
        assert.equal(saved.status, 200);
        assert.equal(saved.value.state, expected, JSON.stringify(saved.value));
        const verified = await act("verify", result.operationId);
        assert.deepEqual(verified.value, saved.value);
        const duplicate = await act("apply", result.operationId);
        assert.deepEqual(duplicate.value, saved.value);
        await act("ack", result.operationId);
        assert.equal(await pending(), null);
        outcomes.push({
          name,
          state: saved.value.state,
          operationId: result.operationId,
        });
        return { ...saved.value, plan: result };
      }
    }
    outcomes.push({
      name,
      state: result.state,
      operationId: result.operationId ?? null,
    });
    return result;
  }
  const [existing] =
    await database`select count(*)::int n from app.coach_private_bookings where coach_profile_id=${coach.profileId}::uuid`;
  assert.equal(
    existing.n,
    0,
    "Only the newly enrolled disposable coach may be used",
  );
  // The harness owns this fresh coach. Clear only its unused catalog to exercise
  // explicit defaults; never borrow or clear retained/seed-coach records.
  await database`delete from app.coach_session_types where coach_profile_id=${coach.profileId}::uuid and run_id=${coach.runId}::uuid`;
  const typeArgs = {
    action: "create",
    target: null,
    name: "Stage One Strength",
    format: "private",
    description: null,
    color: null,
    durationMinutes: 75,
    defaultLocation: null,
    clearLocation: false,
    bookable: null,
  };
  const locationArgs = {
    action: "create",
    target: null,
    publicName: "Stage One Studio",
    label: "Disposable Berlin venue",
    gym: null,
    latitude: 52.52,
    longitude: 13.41,
    replacement: null,
  };
  const clientArgs = {
    action: "create",
    target: null,
    matchEmail: null,
    name: "Lena Stage One",
    email: null,
    clearEmail: false,
  };
  const availabilityArgs = {
    mode: "weekly",
    weeklyAction: null,
    weekdays: [5],
    dates: [],
    ranges: [],
  };
  const names = [
    "get_availability",
    "list_session_types",
    "list_locations",
    "list_external_athletes",
    "get_external_athlete",
  ];
  const weekly = await invoke(
    names[0],
    { section: "weekly", from: null },
    "Show my working hours.",
  );
  assert.equal(weekly.state, "ready");
  assert.ok(weekly.data.today);
  assert.equal(
    (await invoke(names[1], { offset: 0 }, "Show my session types.")).state,
    "ready",
  );
  const venues = await invoke(names[2], { offset: 0 }, "Show my locations.");
  assert.equal(venues.state, "ready");
  assert.ok(venues.data.items.length);
  assert.equal(
    (await invoke(names[3], { after: null }, "Show my external athletes."))
      .state,
    "ready",
  );
  pass(
    "real Auth/premium/pilot-bound owner reads for hours, types, locations and external athletes",
  );

  const defaults = await invoke(
    "change_session_type",
    {
      ...typeArgs,
      action: "defaults",
      name: null,
      format: null,
      durationMinutes: null,
    },
    "Add the default session types.",
  );
  assert.equal(defaults.plan.data.applyMode, "review");
  assert.equal(defaults.data.types.length, 2);
  const created = await invoke(
    "change_session_type",
    typeArgs,
    "Create a 75 minute private session type named Stage One Strength.",
  );
  assert.equal(created.plan.data.applyMode, "direct");
  const typeId = created.target.split(":")[1];
  const [savedType] =
    await database`select duration_minutes,revision from app.coach_session_types where id=${typeId}::uuid`;
  assert.equal(savedType.duration_minutes, 75);
  assert.equal(savedType.revision, 1);
  await invoke(
    "change_session_type",
    {
      ...typeArgs,
      action: "edit",
      target: typeArgs.name,
      name: null,
      format: null,
      durationMinutes: 90,
    },
    "Change Stage One Strength session type to 90 minutes.",
  );
  await invoke(
    "change_session_type",
    {
      ...typeArgs,
      action: "archive",
      target: typeArgs.name,
      name: null,
      format: null,
      durationMinutes: null,
    },
    "Archive Stage One Strength session type.",
  );
  await invoke(
    "change_session_type",
    {
      ...typeArgs,
      action: "restore",
      target: typeArgs.name,
      name: null,
      format: null,
      durationMinutes: null,
    },
    "Restore Stage One Strength session type.",
  );
  const stale = await invoke(
    "change_session_type",
    {
      ...typeArgs,
      action: "edit",
      target: typeArgs.name,
      name: null,
      format: null,
      durationMinutes: 60,
    },
    "Change Stage One Strength session type to 60 minutes.",
    { apply: false },
  );
  const ordinary = await coach.context.request.post(
    base + "/api/coach/session-types",
    {
      headers: { origin: base },
      data: {
        commandId: randomUUID(),
        action: "save",
        id: typeId,
        expectedRevision: 4,
        format: "private",
        name: typeArgs.name,
        description: "",
        color: "#2563eb",
        durationMinutes: 75,
        defaultLocationId: null,
        bookable: true,
      },
    },
  );
  assert.equal(ordinary.status(), 200);
  assert.equal((await act("apply", stale.operationId)).value.state, "conflict");
  await act("ack", stale.operationId);
  pass(
    "chat type defaults/create/edit/archive/restore, exact retry and stale ordinary-edit conflict",
  );

  // MOV-333: actual conversational guidance must not bind a guessed change.
  const typeSnapshot = async () => ({
    types:
      await database`select id,revision,name from app.coach_session_types where coach_profile_id=${coach.profileId}::uuid and run_id=${coach.runId}::uuid order by id`,
    commands: (
      await database`select count(*)::int n from app.assistant_coach_commands where profile_id=${coach.profileId}::uuid`
    )[0].n,
  });
  const beforeHelp = await typeSnapshot();
  const defaultArgs = {
    ...typeArgs,
    action: "defaults",
    name: null,
    format: null,
    durationMinutes: null,
  };
  const ambiguousDefault = await invoke(
    "change_session_type",
    defaultArgs,
    "lets set a default session",
    { apply: false },
  );
  assert.equal(ambiguousDefault.state, "needs-input");
  assert.equal(ambiguousDefault.operationId, undefined);
  assert.match(
    ambiguousDefault.data.message,
    /create a new session type or change an existing/,
  );
  assert.match(
    ambiguousDefault.data.message,
    /only be added to an empty catalog/,
  );
  const mistakenWrite = await invoke(
    "change_session_type",
    typeArgs,
    "what changes can i capply?",
    { apply: false },
  );
  assert.equal(mistakenWrite.state, "needs-input");
  assert.equal(mistakenWrite.operationId, undefined);
  const capabilities = await invoke(
    "get_assistant_help",
    { section: "session-types" },
    "what changes can i capply?",
  );
  assert.equal(capabilities.state, "ready");
  assert.match(
    capabilities.data.message,
    /name, private\/group format, description, color/,
  );
  assert.match(capabilities.data.message, /Stage One Strength/);
  const listedTypes = await invoke(
    "list_session_types",
    { offset: 0 },
    "Show my session types.",
  );
  assert.match(listedTypes.data.message, /Stage One Strength.*75 minutes/);

  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await coach.page.goto(base + "/coach", { waitUntil: "networkidle" });
  await coach.page.locator(".assistant-entry:visible").click();
  const helpDialog = coach.page.getByRole("dialog", {
    name: "Coach assistant",
  });
  const helpComposer = helpDialog.getByRole("textbox", {
    name: "Message your assistant",
  });
  await control({ tool: { name: "change_session_type", args: defaultArgs } });
  await helpComposer.fill("lets set a default session");
  await coach.page.keyboard.press("Enter");
  await expect(helpDialog).toContainText(
    "create a new session type or change an existing",
  );
  await expect(helpDialog).toContainText(
    "Create a 60-minute private session type named Strength",
  );
  await expect(
    helpDialog.getByRole("button", { name: "Apply this change" }),
  ).toHaveCount(0);
  // Even a wrong model tool on a help question cannot revive the earlier request.
  await control({ tool: { name: "change_session_type", args: typeArgs } });
  await helpComposer.fill("what changes can i capply?");
  await coach.page.keyboard.press("Enter");
  await expect(helpDialog.locator(".assistant-result")).toHaveCount(2);
  await expect(helpDialog).not.toContainText("Tell me the specific change");
  await expect(
    helpDialog.getByRole("button", { name: "Apply this change" }),
  ).toHaveCount(0);
  for (const width of [1440, 375, 320]) {
    await coach.page.setViewportSize({ width, height: 1000 });
    const bounds = await helpDialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await expect(helpComposer).toBeVisible();
    await coach.page.screenshot({
      path: path.join(output, `session-type-guidance-${width}.png`),
    });
  }
  assert.deepEqual(await typeSnapshot(), beforeHelp);
  assert.equal(await pending(), null);
  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await coach.page.keyboard.press("Escape");
  await expect(helpDialog).toHaveCount(0);
  await expect(coach.page.locator(".assistant-entry:visible")).toBeFocused();
  const guided = await invoke(
    "change_session_type",
    { ...typeArgs, name: "Guided Strength", durationMinutes: 60 },
    "let’s create a 60-minute private session type named Guided Strength.",
  );
  assert.equal(guided.plan.data.applyMode, "direct");
  assert.equal(guided.state, "committed");
  pass(
    "default-session ambiguity and typo help show actionable guidance without catalog/journal writes; responsive keyboard chat continues to explicit let’s-create",
  );

  // MOV-334: conversation is normal input; non-direct proposals need Apply.
  const naturalName = "Conversation Strength";
  const naturalStart = `I’d like a private session type named ${naturalName}.`;
  const naturalArgs = { ...typeArgs, name: naturalName, durationMinutes: null };
  const incomplete = await invoke(
    "change_session_type",
    naturalArgs,
    naturalStart,
    { apply: false },
  );
  assert.equal(incomplete.operationId, undefined);
  assert.match(incomplete.data.message, /duration/);
  await coach.page.goto(base + "/coach", { waitUntil: "networkidle" });
  await coach.page.locator(".assistant-entry:visible").click();
  const naturalDialog = coach.page.getByRole("dialog", {
    name: "Coach assistant",
  });
  const naturalComposer = naturalDialog.getByRole("textbox", {
    name: "Message your assistant",
  });
  await control({ tool: { name: "change_session_type", args: naturalArgs } });
  await naturalComposer.fill(naturalStart);
  await coach.page.keyboard.press("Enter");
  await expect(naturalDialog).toContainText("duration");
  await expect(
    naturalDialog.getByRole("button", { name: "Apply this change" }),
  ).toHaveCount(0);
  await control({
    tool: {
      name: "change_session_type",
      args: { ...naturalArgs, durationMinutes: 60 },
    },
  });
  await naturalComposer.fill("An hour please.");
  await coach.page.keyboard.press("Enter");
  const naturalApply = naturalDialog.getByRole("button", {
    name: "Apply this change",
  });
  await expect(naturalApply).toBeVisible();
  await expect(naturalDialog).toContainText(`“${naturalName}”, 60 minutes`);
  assert.equal(
    (
      await database`select count(*)::int n from app.coach_session_types where coach_profile_id=${coach.profileId}::uuid and name=${naturalName}`
    )[0].n,
    0,
  );
  assert.ok((await pending()).operationId);
  for (const width of [1440, 375, 320]) {
    await coach.page.setViewportSize({ width, height: 1000 });
    const bounds = await naturalDialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await expect(naturalApply).toBeVisible();
    await coach.page.screenshot({
      path: path.join(output, `conversational-review-${width}.png`),
    });
  }
  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await naturalApply.focus();
  await coach.page.keyboard.press("Enter");
  await expect(naturalDialog.getByText("Saved", { exact: true })).toBeVisible();
  await expect.poll(pending).toBe(null);
  const [naturalSaved] =
    await database`select id,duration_minutes from app.coach_session_types where coach_profile_id=${coach.profileId}::uuid and name=${naturalName}`;
  assert.equal(naturalSaved.duration_minutes, 60);
  await coach.page.keyboard.press("Escape");
  await expect(naturalDialog).toHaveCount(0);

  const naturalHistory = [
    { role: "user", text: naturalStart },
    { role: "user", text: "An hour please." },
  ];
  const naturalEditArgs = {
    ...typeArgs,
    action: "edit",
    target: naturalName,
    name: null,
    format: null,
    durationMinutes: 75,
  };
  const shortEdit = await invoke(
    "change_session_type",
    naturalEditArgs,
    "75 minutes please",
    { apply: false, history: naturalHistory },
  );
  assert.equal(shortEdit.data.applyMode, "review");
  assert.equal(
    (
      await database`select duration_minutes from app.coach_session_types where id=${naturalSaved.id}::uuid`
    )[0].duration_minutes,
    60,
  );
  assert.equal(
    (await act("apply", shortEdit.operationId)).value.state,
    "committed",
  );
  await act("ack", shortEdit.operationId);
  const naturalSnapshot = await typeSnapshot();
  for (const text of [
    "Thanks!",
    "Yes",
    "I love pizza",
    "Don’t change the session type.",
    "Could you explain how session types work?",
    'For reference: "Create a session type named Conversation Strength"',
  ]) {
    const blocked = await invoke("change_session_type", naturalEditArgs, text, {
      apply: false,
      history: naturalHistory,
    });
    assert.equal(blocked.operationId, undefined, text);
    assert.equal(await pending(), null, text);
  }
  assert.deepEqual(await typeSnapshot(), naturalSnapshot);
  const lifecycle = {
    ...typeArgs,
    action: "archive",
    target: naturalName,
    name: null,
    format: null,
    durationMinutes: null,
  };
  const archiveNatural = await invoke(
    "change_session_type",
    lifecycle,
    `I no longer offer ${naturalName} as a session type.`,
  );
  assert.equal(archiveNatural.plan.data.applyMode, "review");
  const restoreNatural = await invoke(
    "change_session_type",
    { ...lifecycle, action: "restore" },
    `I’d like ${naturalName} session type available again.`,
  );
  assert.equal(restoreNatural.plan.data.applyMode, "review");
  pass(
    "conversational multi-turn type create/duration reply and lifecycle paraphrases require review; questions, negation, quotes, acknowledgements and unrelated replies cannot revive a write",
  );

  const location = await invoke(
    "change_location",
    locationArgs,
    "Create location Stage One Studio at Disposable Berlin venue, confirmed coordinates 52.52, 13.41.",
  );
  assert.equal(typeof location.revision, "string");
  await invoke(
    "change_location",
    {
      ...locationArgs,
      action: "update",
      target: locationArgs.publicName,
      publicName: "Stage One Updated Studio",
      label: null,
      latitude: null,
      longitude: null,
    },
    "Rename location Stage One Studio to Stage One Updated Studio.",
  );
  const naturalPrimary = await invoke(
    "change_location",
    {
      ...locationArgs,
      action: "set-primary",
      target: "Stage One Updated Studio",
      publicName: null,
      label: null,
      latitude: null,
      longitude: null,
    },
    "I’d like Stage One Updated Studio as my main training location.",
  );
  assert.equal(naturalPrimary.plan.data.applyMode, "review");
  const original = venues.data.items.find((v) => v.primary);
  assert.ok(original);
  await invoke(
    "change_location",
    {
      ...locationArgs,
      action: "deactivate",
      target: "Stage One Updated Studio",
      replacement: original.name,
      publicName: null,
      label: null,
      latitude: null,
      longitude: null,
    },
    `Deactivate location Stage One Updated Studio and use ${original.name} as the primary replacement.`,
  );
  pass(
    "chat location create/update/primary/deactivation, exact SQL timestamp versions and retained primary replacement",
  );

  const external = await invoke(
    "change_external_athlete",
    clientArgs,
    "I’d like Lena Stage One in my external athlete list.",
  );
  assert.equal(external.plan.data.applyMode, "review");
  const clientId = external.target.split(":")[1];
  await invoke(
    "change_external_athlete",
    {
      ...clientArgs,
      action: "update",
      target: clientArgs.name,
      name: "Lena Updated",
    },
    "Rename external athlete Lena Stage One to Lena Updated.",
  );
  await invoke(
    "change_external_athlete",
    {
      ...clientArgs,
      action: "update",
      target: "Lena Updated",
      name: null,
      email: "stage-athlete@example.invalid",
    },
    "Update external athlete Lena Updated email to stage-athlete@example.invalid.",
  );
  const detail = await invoke(
    "get_external_athlete",
    { target: "Lena Updated", matchEmail: null },
    "Show external athlete Lena Updated.",
  );
  assert.equal(detail.state, "ready");
  assert.equal("sessions" in detail.data, false);
  assert.equal(detail.data.athlete.email, "stage-athlete@example.invalid");
  const invited = await invoke(
    "change_external_invitation",
    { action: "send", target: "Lena Updated", matchEmail: null },
    "I’d like Lena Updated to receive an invitation.",
  );
  assert.equal(invited.plan.data.applyMode, "review");
  assert.ok(invited.data.invitation.id);
  await database`update app.coach_client_invitations set created_at=clock_timestamp()-interval '61 seconds' where id=${invited.data.invitation.id}::uuid and coach_profile_id=${coach.profileId}::uuid`;
  const resent = await invoke(
    "change_external_invitation",
    { action: "resend", target: "Lena Updated", matchEmail: null },
    "Resend the invitation to external athlete Lena Updated.",
  );
  await invoke(
    "change_external_invitation",
    { action: "revoke", target: "Lena Updated", matchEmail: null },
    "Revoke the invitation to external athlete Lena Updated.",
  );
  assert.notEqual(invited.data.invitation.id, resent.data.invitation.id);
  pass(
    "name-first external contact create/edit, bounded detail, saved-recipient invite/resend/revoke and canonical delivery records",
  );

  // MOV-332: use disposable owned data and the real chat/command pipeline.
  await invoke(
    "change_availability",
    {
      ...availabilityArgs,
      weekdays: [2],
      ranges: [{ startHour: 10, endHour: 12, location: original.name }],
    },
    `Set Tuesday working hours 10:00–12:00 at ${original.name}.`,
  );
  const eveningVenue = await invoke(
    "change_location",
    { ...locationArgs, publicName: "Evening Choice Studio" },
    "Create location Evening Choice Studio at Disposable Berlin venue, confirmed coordinates 52.52,13.41.",
  );
  const eveningArgs = {
    ...availabilityArgs,
    weekdays: [2],
    ranges: [{ startHour: 18, endHour: 19, location: null }],
  };
  const reported = "add working hours on tuesdays between 6pm and 7 pm";
  const beforeClarification = (
    await database`select count(*)::int n from app.assistant_coach_commands where profile_id=${coach.profileId}::uuid and family='availability'`
  )[0].n;
  const clarification = await invoke(
    "change_availability",
    eveningArgs,
    reported,
    { apply: false },
  );
  assert.equal(clarification.state, "needs-input");
  assert.equal(clarification.operationId, undefined);
  assert.match(
    clarification.data.message,
    /Which training location.*tuesday 18:00–19:00/,
  );
  assert.ok(clarification.data.choices.length >= 2);
  const guessed = await invoke(
    "change_availability",
    {
      ...eveningArgs,
      ranges: [{ ...eveningArgs.ranges[0], location: "Evening Choice Studio" }],
    },
    reported,
    { apply: false },
  );
  assert.match(guessed.data.message, /Which training location/);
  assert.equal(guessed.operationId, undefined);
  assert.equal(
    (
      await database`select count(*)::int n from app.assistant_coach_commands where profile_id=${coach.profileId}::uuid and family='availability'`
    )[0].n,
    beforeClarification,
  );

  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await coach.page.goto(base + "/coach", { waitUntil: "networkidle" });
  await control({ tool: { name: "change_availability", args: eveningArgs } });
  await coach.page.locator(".assistant-entry:visible").click();
  const availabilityDialog = coach.page.getByRole("dialog", {
    name: "Coach assistant",
  });
  await availabilityDialog
    .getByRole("textbox", { name: "Message your assistant" })
    .fill(reported);
  await coach.page.keyboard.press("Enter");
  await expect(availabilityDialog).toContainText("Which training location");
  await expect(availabilityDialog).toContainText("18:00–19:00");
  for (const width of [1440, 375, 320]) {
    await coach.page.setViewportSize({ width, height: 1000 });
    const bounds = await availabilityDialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await expect(
      availabilityDialog
        .locator(".assistant-choices button")
        .filter({ hasText: original.name }),
    ).toBeVisible();
    await coach.page.screenshot({
      path: path.join(output, `availability-location-choice-${width}.png`),
    });
  }
  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await control({
    tool: {
      name: "change_availability",
      args: {
        ...eveningArgs,
        ranges: [{ ...eveningArgs.ranges[0], location: original.id }],
      },
    },
  });
  const choice = availabilityDialog
    .locator(".assistant-choices button")
    .filter({ hasText: original.name });
  await choice.focus();
  await coach.page.keyboard.press("Enter");
  await expect(
    availabilityDialog.getByRole("button", { name: "Apply this change" }),
  ).toBeVisible();
  await expect(availabilityDialog).toContainText("Existing working hours");
  const priorTuesday = await invoke(
    "get_availability",
    { section: "weekly", from: null },
    "Show my weekly working hours.",
  );
  assert.deepEqual(
    priorTuesday.data.items.find((d) => d.weekday === "tuesday").hours,
    [{ location: original.name, hours: ["10:00–12:00"] }],
  );
  await availabilityDialog
    .getByRole("button", { name: "Apply this change" })
    .click();
  await expect(
    availabilityDialog.getByText("Saved", { exact: true }),
  ).toBeVisible();
  await expect.poll(pending, { timeout: 15000 }).toBeNull();
  await coach.page.keyboard.press("Escape");
  const afterAdd = await invoke(
    "get_availability",
    { section: "weekly", from: null },
    "Show my weekly working hours.",
  );
  assert.deepEqual(
    afterAdd.data.items.find((d) => d.weekday === "tuesday").hours,
    [{ location: original.name, hours: ["10:00–12:00", "18:00–19:00"] }],
  );
  for (const item of priorTuesday.data.items.filter(
    (d) => d.weekday !== "tuesday",
  ))
    assert.deepEqual(
      afterAdd.data.items.find((d) => d.weekday === item.weekday),
      item,
    );
  const duplicate = await invoke(
    "change_availability",
    {
      ...eveningArgs,
      ranges: [{ ...eveningArgs.ranges[0], location: original.name }],
    },
    reported + ` at ${original.name}.`,
    { apply: false },
  );
  assert.equal(duplicate.state, "ready");
  assert.equal(duplicate.operationId, undefined);
  const overlap = await invoke(
    "change_availability",
    {
      ...eveningArgs,
      ranges: [{ ...eveningArgs.ranges[0], location: "Evening Choice Studio" }],
    },
    reported + " at Evening Choice Studio.",
    { apply: false },
  );
  assert.equal(overlap.state, "needs-input");
  assert.match(
    overlap.data.message,
    /already has working hours at another location/,
  );
  assert.equal(
    (
      await invoke(
        "get_availability",
        { section: "weekly", from: null },
        "Show my weekly working hours.",
      )
    ).data.revision,
    afterAdd.data.revision,
  );
  await invoke(
    "change_location",
    {
      ...locationArgs,
      action: "deactivate",
      target: "Evening Choice Studio",
      replacement: null,
      publicName: null,
      label: null,
      latitude: null,
      longitude: null,
    },
    "Deactivate location Evening Choice Studio.",
  );
  const sole = await invoke(
    "change_availability",
    {
      ...availabilityArgs,
      weekdays: [2],
      ranges: [{ startHour: 20, endHour: 21, location: null }],
    },
    "Add Tuesday working hours between 8pm and 9 pm.",
  );
  assert.equal(sole.plan.data.applyMode, "direct");
  await invoke(
    "change_availability",
    {
      ...availabilityArgs,
      weekdays: [2],
      ranges: [{ startHour: 10, endHour: 12, location: original.name }],
    },
    `Set Tuesday working hours 10:00–12:00 at ${original.name}.`,
  );
  assert.deepEqual(
    (
      await invoke(
        "get_availability",
        { section: "weekly", from: null },
        "Show my weekly working hours.",
      )
    ).data.items.find((d) => d.weekday === "tuesday").hours,
    [{ location: original.name, hours: ["10:00–12:00"] }],
  );
  assert.ok(eveningVenue.target);
  pass(
    "reported 6pm–7pm request, explicit responsive location choices, keyboard follow-up/Apply, additive morning retention, duplicate/no-overwrite and sole-venue direct add",
  );

  const conversationalHours = {
    ...availabilityArgs,
    weeklyAction: "add",
    weekdays: [2],
    ranges: [{ startHour: 18, endHour: 19, location: original.name }],
  };
  const hoursStatement = `I can teach on Tuesdays from 6pm to 7pm at ${original.name}.`;
  const conflictingMode = await invoke(
    "change_availability",
    { ...conversationalHours, weeklyAction: "replace" },
    `Add Tuesday hours 18:00–19:00 at ${original.name}.`,
    { apply: false },
  );
  assert.equal(conflictingMode.operationId, undefined);
  assert.match(conflictingMode.data.message, /request says to add/);
  const guessedHours = await invoke(
    "change_availability",
    conversationalHours,
    `I need Tuesday working hours at ${original.name}.`,
    { apply: false },
  );
  assert.equal(guessedHours.operationId, undefined);
  assert.match(guessedHours.data.message, /exact start and end/);

  const clarifyMode = await invoke(
    "change_availability",
    { ...conversationalHours, weeklyAction: null },
    hoursStatement,
    { apply: false },
  );
  assert.equal(clarifyMode.operationId, undefined);
  assert.match(clarifyMode.data.message, /add these hours.*replace/);
  const beforeConversationalHours = await invoke(
    "get_availability",
    { section: "weekly", from: null },
    "Show my working hours.",
  );
  const hoursReview = await invoke(
    "change_availability",
    conversationalHours,
    hoursStatement,
    { apply: false },
  );
  assert.equal(hoursReview.data.applyMode, "review");
  const waitingHours = await invoke(
    "get_availability",
    { section: "weekly", from: null },
    "Show my working hours.",
  );
  assert.deepEqual(
    waitingHours.data.items,
    beforeConversationalHours.data.items,
  );
  assert.equal(
    (await act("apply", hoursReview.operationId)).value.state,
    "committed",
  );
  await act("ack", hoursReview.operationId);
  const naturalHours = await invoke(
    "get_availability",
    { section: "weekly", from: null },
    "Show my working hours.",
  );
  assert.deepEqual(
    naturalHours.data.items.find((d) => d.weekday === "tuesday").hours,
    [{ location: original.name, hours: ["10:00–12:00", "18:00–19:00"] }],
  );
  await invoke(
    "change_availability",
    {
      ...availabilityArgs,
      weekdays: [2],
      ranges: [{ startHour: 10, endHour: 12, location: original.name }],
    },
    `Set Tuesday hours 10:00–12:00 at ${original.name}.`,
  );
  pass(
    "conversational location, athlete, invitation and weekly hours actions use review; weeklyAction is clarified and Add preserves existing morning cells",
  );

  await invoke(
    "change_availability",
    {
      ...availabilityArgs,
      weekdays: [1],
      ranges: [{ startHour: 9, endHour: 12, location: original.name }],
    },
    `Set Monday working hours 09:00–12:00 at ${original.name}.`,
  );
  const monday = (
    await invoke(
      "get_availability",
      { section: "weekly", from: null },
      "Show my weekly working hours.",
    )
  ).data.items.find((d) => d.weekday === "monday");
  await invoke(
    "change_availability",
    {
      ...availabilityArgs,
      ranges: [{ startHour: 9, endHour: 15, location: original.name }],
    },
    `Set Friday working hours 09:00–15:00 at ${original.name}.`,
  );
  assert.deepEqual(
    (
      await invoke(
        "get_availability",
        { section: "weekly", from: null },
        "Show my weekly working hours.",
      )
    ).data.items.find((d) => d.weekday === "monday"),
    monday,
  );
  const today = weekly.data.today,
    day = (offset) =>
      new Date(Date.parse(today + "T12:00:00Z") + offset * 86400000)
        .toISOString()
        .slice(0, 10),
    date = day(3);
  // Restoration must remove this request's coverage on every calendar day.
  // Today+3 can itself be Monday or Friday, which the earlier checks populated.
  const weekday = new Date(date + "T12:00:00Z").getUTCDay();
  const weekdayName = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ][weekday];
  await invoke(
    "change_availability",
    { ...availabilityArgs, weekdays: [weekday || 7], ranges: [] },
    `Clear ${weekdayName} working hours.`,
  );
  const currentType = (
    await database`select revision from app.coach_session_types where id=${typeId}::uuid`
  )[0];
  const booked = await coach.context.request.post(
    base + "/api/session-bookings?coach=true",
    {
      headers: { origin: base },
      data: {
        commandId: randomUUID(),
        action: "create",
        typeId,
        typeRevision: currentType.revision,
        locationId: original.id,
        externalClientId: clientId,
        startsAt: date + "T12:00:00Z",
        durationMinutes: 75,
      },
    },
  );
  assert.equal(booked.status(), 200, await booked.text());
  const booking = await booked.json();
  assert.ok(booking.bookingId);
  const snapshot = async () =>
    (
      await database`select to_jsonb(b) value from app.coach_private_bookings b where id=${booking.bookingId}::uuid`
    )[0].value;
  const beforeBooking = await snapshot();
  await invoke(
    "change_session_type",
    {
      ...typeArgs,
      action: "edit",
      target: typeArgs.name,
      name: null,
      format: null,
      durationMinutes: 90,
    },
    "Change Stage One Strength session type to 90 minutes.",
  );
  await invoke(
    "change_session_type",
    {
      ...typeArgs,
      action: "archive",
      target: typeArgs.name,
      name: null,
      format: null,
      durationMinutes: null,
    },
    "Archive Stage One Strength session type.",
  );
  await invoke(
    "change_session_type",
    {
      ...typeArgs,
      action: "restore",
      target: typeArgs.name,
      name: null,
      format: null,
      durationMinutes: null,
    },
    "Restore Stage One Strength session type.",
  );
  assert.deepEqual(await snapshot(), beforeBooking);
  const off = await invoke(
    "change_availability",
    {
      mode: "unavailable",
      weeklyAction: null,
      weekdays: [],
      dates: [date],
      ranges: [],
    },
    `I am off ${date}.`,
  );
  assert.equal(off.data.retainedSessionCount, 1);
  assert.deepEqual(await snapshot(), beforeBooking);
  await invoke(
    "change_availability",
    {
      mode: "custom",
      weeklyAction: null,
      weekdays: [],
      dates: [date],
      ranges: [{ startHour: 10, endHour: 13, location: original.name }],
    },
    `Set working hours on ${date} 10:00–13:00 at ${original.name}.`,
  );
  const requestType = (
    await database`select revision from app.coach_session_types where id=${typeId}::uuid`
  )[0];
  const requested = await athlete.context.request.post(
    base + "/api/session-bookings",
    {
      headers: { origin: base },
      data: {
        commandId: randomUUID(),
        typeId,
        typeRevision: requestType.revision,
        locationId: original.id,
        startsAt: date + "T09:00:00Z",
      },
    },
  );
  assert.equal(requested.status(), 200, await requested.text());
  const request = await requested.json();
  assert.equal(request.requestStatus, "pending");
  const restored = await invoke(
    "change_availability",
    {
      mode: "restore",
      weeklyAction: null,
      weekdays: [],
      dates: [date],
      ranges: [],
    },
    `Restore weekly hours on ${date}.`,
  );
  assert.equal(restored.data.closedRequestCount, 1);
  assert.deepEqual(await snapshot(), beforeBooking);
  assert.notEqual(
    (
      await database`select status from app.coach_booking_requests where id=${request.requestId}::uuid`
    )[0].status,
    "pending",
  );
  await invoke(
    "change_external_athlete",
    {
      ...clientArgs,
      action: "update",
      target: "Lena Updated",
      name: null,
      email: "updated-stage-athlete@example.invalid",
    },
    "Update external athlete Lena Updated email to updated-stage-athlete@example.invalid.",
  );
  assert.deepEqual(await snapshot(), beforeBooking);
  const batch = await invoke(
    "change_availability",
    {
      mode: "unavailable",
      weeklyAction: null,
      weekdays: [],
      dates: [day(4), day(5)],
      ranges: [],
    },
    `Take ${day(4)} through ${day(5)} off.`,
    { apply: false },
  );
  assert.equal(batch.data.applyMode, "review");
  const beforeBatch =
    await database`select count(*)::int n from app.coach_availability_operations where operation_id=${batch.operationId}::uuid`;
  assert.equal(beforeBatch[0].n, 0);
  await act("apply", batch.operationId);
  await act("ack", batch.operationId);
  assert.equal(
    (
      await invoke(
        "get_availability",
        { section: "dates", from: date },
        "Show my days off.",
      )
    ).state,
    "ready",
  );
  pass(
    "weekly/date custom/day off/restoration and explicit exact-scope atomic batch apply",
  );

  const question = await invoke(
    "change_external_athlete",
    { ...clientArgs, name: "Never Created" },
    "What if I added Never Created as an external athlete?",
    { expected: "needs-input" },
  );
  assert.equal(question.state, "needs-input");
  assert.equal(question.operationId, undefined);
  assert.equal(await pending(), null);
  await invoke(
    "change_external_athlete",
    { ...clientArgs, name: "Duplicate Athlete" },
    "Add Duplicate Athlete as an external athlete.",
  );
  await invoke(
    "change_external_athlete",
    { ...clientArgs, name: "Duplicate Athlete" },
    "Add Duplicate Athlete as an external athlete.",
  );
  const ambiguous = await invoke(
    "change_external_athlete",
    {
      ...clientArgs,
      action: "update",
      target: "Duplicate Athlete",
      name: "Chosen Athlete",
    },
    "Rename external athlete Duplicate Athlete to Chosen Athlete.",
    { expected: "needs-input" },
  );
  assert.equal(ambiguous.operationId, undefined);
  assert.equal(ambiguous.data.choices.length, 2);
  const modelSelected = await invoke(
    "change_external_athlete",
    {
      ...clientArgs,
      action: "update",
      target: ambiguous.data.choices[0].id,
      name: "Never Selected",
    },
    "Rename external athlete Duplicate Athlete to Chosen Athlete.",
    { expected: "needs-input" },
  );
  assert.equal(modelSelected.operationId, undefined);
  assert.equal(modelSelected.data.choices.length, 2);
  await invoke(
    "change_external_athlete",
    {
      ...clientArgs,
      action: "update",
      target: ambiguous.data.choices[0].id,
      name: "Chosen Athlete",
    },
    `Rename external athlete Duplicate Athlete ${ambiguous.data.choices[0].id} to Chosen Athlete.`,
  );
  assert.equal(await pending(), null);
  const unresolved = await invoke(
    "change_external_athlete",
    { ...clientArgs, name: "Pending Athlete" },
    "Add Pending Athlete as an external athlete.",
    { apply: false },
  );
  assert.equal(
    (await act("apply", unresolved.operationId, athlete)).status,
    403,
  );
  assert.equal(
    (await act("verify", unresolved.operationId, stranger)).status,
    403,
  );
  assert.equal(
    (await act("apply", unresolved.operationId, coach, "https://other.test"))
      .status,
    400,
  );
  const blocked = await invoke(
    "change_external_athlete",
    { ...clientArgs, name: "Blocked Athlete" },
    "Add Blocked Athlete as an external athlete.",
    { apply: false },
  );
  assert.equal(blocked.state, "conflict");
  await act("discard", unresolved.operationId);
  assert.equal(
    (await act("apply", unresolved.operationId)).value.state,
    "rejected",
  );
  assert.equal(await pending(), null);
  pass(
    "questions do not bind, duplicate names clarify, cross-actor/origin denial and cross-turn unresolved fence",
  );

  // The mounted production interface submits a direct plan itself. Only model
  // tool selection is mocked; Auth, stream, prepare/apply, SQL and refresh are real.
  await coach.page.goto(base + "/coach/athletes/external", {
    waitUntil: "networkidle",
  });
  await control({
    tool: {
      name: "change_external_athlete",
      args: { ...clientArgs, name: "Browser Athlete" },
    },
  });
  const entry = () => coach.page.locator(".assistant-entry:visible"),
    dialog = () => coach.page.getByRole("dialog", { name: "Coach assistant" });
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await coach.page
    .getByRole("textbox", { name: "Message your assistant" })
    .fill("Add Browser Athlete as an external athlete.");
  await coach.page.keyboard.press("Enter");
  await expect(dialog().getByText("Saved", { exact: true })).toBeVisible({
    timeout: 30000,
  });
  assert.equal(
    (
      await database`select count(*)::int n from app.coach_external_clients where coach_profile_id=${coach.profileId}::uuid and name='Browser Athlete'`
    )[0].n,
    1,
  );
  await coach.page.keyboard.press("Escape");
  await expect(
    coach.page.getByText("Browser Athlete", { exact: true }),
  ).toBeVisible();
  await coach.page.goto(base + "/coach/session-types", {
    waitUntil: "networkidle",
  });
  await coach.page
    .getByRole("button", { name: "Create session type", exact: true })
    .click();
  await coach.page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Unsaved local draft");
  await control({
    tool: {
      name: "change_session_type",
      args: { ...typeArgs, name: "Browser Type" },
    },
  });
  await entry().click();
  await coach.page
    .getByRole("textbox", { name: "Message your assistant" })
    .fill(
      'Create a private session type named "Browser Type" with duration 75 minutes.',
    );
  await coach.page.keyboard.press("Enter");
  await expect(dialog().getByText("Saved", { exact: true })).toHaveCount(1, {
    timeout: 30000,
  });
  await coach.page.keyboard.press("Escape");
  await expect(
    coach.page.getByRole("textbox", { name: "Name", exact: true }),
  ).toHaveValue("Unsaved local draft");
  await coach.page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await expect(
    coach.page.getByRole("heading", { name: "Browser Type", exact: true }),
  ).toBeVisible();
  pass(
    "assistant commits refresh contact/catalog reads and preserve an active catalog draft until explicitly discarded",
  );
  const draftVenue = await invoke(
    "change_location",
    { ...locationArgs, publicName: "Draft Venue" },
    'Create location "Draft Venue" at Disposable Berlin venue with confirmed coordinates 52.52,13.41.',
  );
  await coach.page.goto(base + "/profile/coach", { waitUntil: "networkidle" });
  await coach.page
    .getByRole("button", { name: "Edit training locations", exact: true })
    .click();
  const venueCard = coach.page.locator(".coach-training-location-card").filter({
    has: coach.page.getByRole("heading", {
      name: "Draft Venue",
      exact: true,
    }),
  });
  await venueCard.locator("summary").filter({ hasText: "Edit" }).click();
  const venueForm = venueCard.locator(".coach-location-edit-form");
  await venueForm
    .locator('input[name="publicName"]')
    .fill("Unsaved venue draft");
  const originalVersion = await venueForm
    .locator('input[name="expectedUpdatedAt"]')
    .inputValue();
  await coach.page
    .getByRole("button", { name: "Close editing panel", exact: true })
    .click();
  await control({
    tool: {
      name: "change_location",
      args: {
        ...locationArgs,
        action: "update",
        target: "Draft Venue",
        publicName: "Assistant Venue",
        label: null,
        latitude: null,
        longitude: null,
      },
    },
  });
  await entry().click();
  await coach.page
    .getByRole("textbox", { name: "Message your assistant" })
    .fill('Rename location "Draft Venue" to "Assistant Venue".');
  await coach.page.keyboard.press("Enter");
  await expect(dialog().getByText("Saved", { exact: true })).toHaveCount(1, {
    timeout: 30000,
  });
  await coach.page.keyboard.press("Escape");
  await coach.page
    .getByRole("button", { name: "Edit training locations", exact: true })
    .click();
  const updatedCard = coach.page
    .locator(".coach-training-location-card")
    .filter({
      has: coach.page.getByRole("heading", {
        name: "Assistant Venue",
        exact: true,
      }),
    });
  await expect(updatedCard.locator('input[name="publicName"]')).toHaveValue(
    "Unsaved venue draft",
  );
  await expect(
    updatedCard.locator(
      '.coach-location-edit-form input[name="expectedUpdatedAt"]',
    ),
  ).toHaveValue(originalVersion);
  await expect(updatedCard).toContainText("Your draft was kept");
  await updatedCard
    .getByRole("button", { name: "Save location", exact: true })
    .click();
  await expect(
    updatedCard.locator(".coach-location-action-result.conflict"),
  ).toBeVisible();
  assert.equal(
    (
      await database`select public_name from app.coach_training_locations where id=${draftVenue.target.split(":")[1]}::uuid`
    )[0].public_name,
    "Assistant Venue",
  );
  await updatedCard.locator("summary").filter({ hasText: "Edit" }).click();
  await coach.page
    .getByRole("button", { name: "Close editing panel", exact: true })
    .click();
  pass(
    "assistant location refresh keeps the original ordinary-edit baseline and rejects a stale draft without overwriting the newer saved venue",
  );
  const lost = await invoke(
    "change_external_athlete",
    { ...clientArgs, name: "Recovered Athlete" },
    "Add Recovered Athlete as an external athlete.",
    { apply: false },
  );
  await coach.page.reload({ waitUntil: "networkidle" });
  await entry().click();
  await expect(dialog()).toContainText("Recovered Athlete");
  await expect(dialog()).not.toContainText("Browser Athlete");
  await dialog().getByRole("button", { name: "Retry same change" }).click();
  await expect(dialog().getByText("Saved", { exact: true })).toBeVisible();
  assert.equal(
    (
      await database`select count(*)::int n from app.coach_external_clients where coach_profile_id=${coach.profileId}::uuid and name='Recovered Athlete'`
    )[0].n,
    1,
  );
  assert.equal(
    (await act("verify", lost.operationId)).value.state,
    "committed",
  );
  for (const width of [1440, 375, 320]) {
    await coach.page.setViewportSize({ width, height: 900 });
    await coach.page.screenshot({
      path: path.join(output, `stage-one-real-chat-${width}.png`),
      fullPage: false,
    });
  }
  await coach.page.keyboard.press("Escape");
  pass(
    "real browser chat automatically applies one direct plan, reload clears transcript and exact pending recovery commits once",
  );
  const visibleWeekly = await invoke(
    "get_availability",
    { section: "weekly", from: null },
    "Show my working hours.",
  );
  const visibleDates = await invoke(
    "get_availability",
    { section: "dates", from: null },
    "Show my days off.",
  );
  const [profile] =
    await database`select * from app.coach_profiles where profile_id=${coach.profileId}::uuid`;
  const visibility = (value) =>
    database.begin(async (tx) => {
      await tx.unsafe("set local role app_runtime");
      await tx`select set_config('app.current_auth_user_id',${coach.authId},true),set_config('app.current_profile_id',${coach.profileId},true),set_config('app.current_run_id',${coach.runId},true),set_config('app.current_run_role','member',true)`;
      await tx`select app.upsert_owned_coach_profile(${profile.display_name},${profile.bio},array['Boxing'],${profile.timezone},${value},${profile.selected_gym_id}::uuid,${profile.location_kind === "independent" ? profile.public_location_label : null},${profile.location_kind === "independent" ? profile.latitude : null}::numeric,${profile.location_kind === "independent" ? profile.longitude : null}::numeric,${profile.location_kind === "independent" ? profile.location_source : null},${profile.location_kind === "independent" ? profile.location_provider : null})`;
    });
  await visibility("hidden");
  try {
    const hiddenWeekly = await invoke(
      "get_availability",
      { section: "weekly", from: null },
      "Show my working hours.",
    );
    const hiddenDates = await invoke(
      "get_availability",
      { section: "dates", from: null },
      "Show my days off.",
    );
    assert.deepEqual(hiddenWeekly.data.items, visibleWeekly.data.items);
    assert.deepEqual(hiddenDates.data.items, visibleDates.data.items);
    assert.ok(hiddenWeekly.data.items.some((item) => item.hours.length));
    const commandCount = (
      await database`select count(*)::int n from app.assistant_coach_commands where profile_id=${coach.profileId}::uuid`
    )[0].n;
    const savedHidden = await invoke(
      "change_availability",
      availabilityArgs,
      "Clear Friday working hours.",
    );
    assert.equal(savedHidden.state, "committed");
    assert.ok(savedHidden.operationId);
    const repeatedHidden = await act("apply", savedHidden.operationId);
    assert.equal(repeatedHidden.value.state, "committed");
    assert.equal(
      (
        await database`select count(*)::int n from app.assistant_coach_commands where profile_id=${coach.profileId}::uuid`
      )[0].n,
      commandCount + 1,
    );
    const foreign = await athlete.context.request.post(
      base + "/api/assistant",
      {
        headers: { origin: base },
        data: {
          scope,
          turnId: randomUUID(),
          channel: "chat",
          view: "coach",
          context: "availability",
          messages: [{ role: "user", text: "Show my working hours." }],
        },
      },
    );
    assert.equal(foreign.status(), 403);
    assert.equal(
      (
        await database`select visibility from app.coach_profiles where profile_id=${coach.profileId}::uuid`
      )[0].visibility,
      "hidden",
    );
    pass(
      "approved hidden coach reads and saves owned working hours with exact retry; visibility stays private and foreign actors remain blocked",
    );
  } finally {
    await visibility(profile.visibility);
  }
  const before = await database`select count(*)::int n from auth.users`;
  assert.equal(
    before[0].n,
    authCount,
    "External contacts/invitations must not create or claim Auth accounts",
  );
  assert.equal(
    (
      await database`select count(*)::int n from app.assistant_coach_commands where profile_id=${coach.profileId}::uuid and not acknowledged`
    )[0].n,
    0,
  );
  await writeFile(
    path.join(output, "assistant-stage-one-results.json"),
    JSON.stringify(
      { outcomes, authUsers: before[0].n, externalClient: clientId },
      null,
      2,
    ),
  );
}
