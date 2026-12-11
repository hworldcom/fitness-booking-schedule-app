// MOV-304: real isolated Auth/API/canonical SQL, with only provider selection mocked.
import assert from "node:assert/strict";
import { rehearseVoiceIntegration } from "./assistant-voice-integration.mjs";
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
  const voice = fixture.voice
    ? await rehearseVoiceIntegration({
        base,
        coach,
        athlete,
        database,
        scope,
        control,
        pass,
        output,
      })
    : null;
  const voiceTools = new Set();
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
      channel = fixture.voice ? "voice" : "chat",
      history = [],
    } = {},
  ) {
    await control({ tool: { name, args } });
    if (voice && channel === "voice") {
      text = await voice.transcribe(text);
      voiceTools.add(name);
    }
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
  // The choice submits an authenticated read/preparation. Wait for its bounded
  // lifecycle before asserting the proposal, rather than assuming a5s reply.
  await expect(
    availabilityDialog.getByRole("button", { name: "Stop reply", exact: true }),
  ).toHaveCount(0, { timeout: 65000 });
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
  // MOV-335: a typed saved name must survive model UUID selection and a read.
  const typedVenueName = "Fictional pilot location";
  const typedVenue = await invoke(
    "change_location",
    {
      ...locationArgs,
      publicName: typedVenueName,
      label: "Disposable typed reply venue",
      latitude: 52.53,
      longitude: 13.42,
    },
    'Create location "Fictional pilot location" at Disposable typed reply venue, confirmed coordinates 52.53,13.42.',
  );
  const typedVenueId = typedVenue.target.split(":")[1];
  // MOV-337: real owned reads, only reverse/provider transport is fictional.
  const addressSnapshot = async () => ({
    locations:
      await database`select to_jsonb(l) value from app.coach_training_locations l where profile_id=${coach.profileId}::uuid order by id`,
    journals:
      await database`select count(*)::int n from app.assistant_coach_commands where profile_id=${coach.profileId}::uuid`,
  });
  const beforeAddresses = await addressSnapshot();
  await control({ addressMode: "ok" });
  const addresses = await invoke(
    "get_location_addresses",
    { offset: 0 },
    "could you show me address of all locatioins",
  );
  assert.equal(addresses.state, "ready");
  assert.equal(addresses.operationId, undefined);
  assert.ok(addresses.data.items.length > 1);
  assert.ok(
    addresses.data.items.every((l) => l.addressStatus === "approximate"),
  );
  assert.match(
    addresses.data.message,
    /approximate address: Fictional QA Street 12, Berlin, Germany/,
  );
  assert.match(addresses.data.message, /Geoapify/);
  const countAddresses = async () =>
    (
      await (
        await coach.context.request.get(base + "/api/qa-assistant", {
          headers: { "x-qa-assistant": fixture.controlSecret },
        })
      ).json()
    ).addressCalls;
  const addressCalls = await countAddresses();
  await invoke(
    "get_location_addresses",
    { offset: 0 },
    "Show all saved location addresses.",
  );
  assert.equal(await countAddresses(), addressCalls);
  for (const mode of ["partial", "empty", "unconfigured", "nohouse"]) {
    await control({ addressMode: mode });
    const result = await invoke(
      "get_location_addresses",
      { offset: 0 },
      "Show the addresses of my saved pins.",
    );
    assert.equal(result.operationId, undefined);
    if (mode === "partial") {
      assert.ok(
        result.data.items.some((l) => l.addressStatus === "approximate"),
      );
      assert.ok(
        result.data.items.some((l) => l.addressStatus === "unavailable"),
      );
      assert.ok(result.data.items.some((l) => l.addressStatus === "not-found"));
    } else if (mode === "empty")
      assert.ok(
        result.data.items.every((l) => l.addressStatus === "not-found"),
      );
    else if (mode === "unconfigured") {
      assert.equal(await countAddresses(), 0);
      assert.ok(
        result.data.items.every((l) => l.addressStatus === "unavailable"),
      );
    } else {
      assert.ok(
        result.data.items.every(
          (l) => l.addressStatus === "approximate" && !l.houseNumberAvailable,
        ),
      );
      assert.match(result.data.message, /House number unavailable/);
    }
  }
  await control({ addressMode: "ok" });
  await invoke(
    "list_locations",
    { offset: 0 },
    "Show my training location names.",
  );
  assert.equal(await countAddresses(), 0);
  const unsolicited = await invoke(
    "get_location_addresses",
    { offset: 0 },
    "Show my session types.",
  );
  assert.equal(unsolicited.state, "needs-input");
  assert.equal(await countAddresses(), 0);
  const deniedAddress = await athlete.context.request.post(
    base + "/api/assistant",
    {
      headers: { origin: base },
      data: {
        scope,
        turnId: randomUUID(),
        channel: "chat",
        view: "coach",
        context: "general",
        messages: [{ role: "user", text: "Show all saved addresses." }],
      },
    },
  );
  assert.equal(deniedAddress.status(), 403);
  assert.equal(await countAddresses(), 0);
  await coach.page.goto(base + "/coach", { waitUntil: "networkidle" });
  await control({ tool: { name: "list_locations", args: { offset: 0 } } });
  await coach.page.locator(".assistant-entry:visible").click();
  const addressDialog = coach.page.getByRole("dialog", {
    name: "Coach assistant",
  });
  await addressDialog
    .getByRole("textbox", { name: "Message your assistant" })
    .fill("could you show me address of all locatioins");
  await coach.page.keyboard.press("Enter");
  await expect(addressDialog).toContainText(
    "approximate address: Fictional QA Street 12",
  );
  await expect(
    addressDialog.getByRole("button", { name: "Apply this change" }),
  ).toHaveCount(0);
  for (const width of [1440, 375, 320]) {
    await coach.page.setViewportSize({ width, height: 1000 });
    const bounds = await addressDialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await coach.page.screenshot({
      path: path.join(output, `location-addresses-${width}.png`),
    });
  }
  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await coach.page.keyboard.press("Escape");
  await expect(coach.page.locator(".assistant-entry:visible")).toBeFocused();
  assert.equal(await pending(), null);
  assert.deepEqual(await addressSnapshot(), beforeAddresses);
  pass(
    "owned saved-pin reverse addresses are approximate, cached, truthful on partial/no-result/unconfigured/no-house states, foreign/unsolicited reads blocked, no Apply/journal/location changes, responsive1440/375/320 and keyboard",
  );

  const typedInitial = "ok lets change tuesday hours to 2pm until 6 pm";
  const typedReply = "Use Fictional pilot location for that change.";
  const typedArgs = {
    ...availabilityArgs,
    weeklyAction: "replace",
    weekdays: [2],
    ranges: [{ startHour: 14, endHour: 18, location: null }],
  };
  const browserMessages = [];
  const captureMessages = (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/assistant"
    )
      browserMessages.push(request.postDataJSON().messages);
  };
  coach.page.on("request", captureMessages);
  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await coach.page.goto(base + "/coach", { waitUntil: "networkidle" });
  await control({ tool: { name: "change_availability", args: typedArgs } });
  await coach.page.locator(".assistant-entry:visible").click();
  const typedDialog = coach.page.getByRole("dialog", {
    name: "Coach assistant",
  });
  const typedComposer = typedDialog.getByRole("textbox", {
    name: "Message your assistant",
  });
  await typedComposer.fill(typedInitial);
  await coach.page.keyboard.press("Enter");
  await expect(typedDialog).toContainText("Which training location");
  await expect(typedDialog).toContainText("14:00–18:00");
  await control({
    tools: [
      { name: "get_availability", args: { section: "weekly", from: null } },
      {
        name: "change_availability",
        args: {
          ...typedArgs,
          ranges: [{ startHour: 14, endHour: 18, location: typedVenueId }],
        },
      },
    ],
  });
  await typedComposer.fill(typedReply);
  await coach.page.keyboard.press("Enter");
  const typedApply = typedDialog.getByRole("button", {
    name: "Apply this change",
  });
  await expect(typedApply).toBeVisible();
  await expect(typedDialog).toContainText("Current recurring weekly hours.");
  await expect(typedDialog).toContainText(
    `Replace tuesday working hours with 14:00–18:00 at ${typedVenueName}`,
  );
  await expect(typedDialog).not.toContainText(
    "Which weekday or date, start and end times",
  );
  assert.equal(browserMessages.length, 2);
  assert.equal(browserMessages[1][0].text, typedInitial);
  assert.ok(
    browserMessages[1].some(
      (message) =>
        message.role === "assistant" &&
        message.text.includes("Which training location") &&
        message.text.includes(typedVenueName),
    ),
  );
  assert.equal(browserMessages[1].at(-1).text, typedReply);
  coach.page.off("request", captureMessages);
  const beforeTypedApply = await invoke(
    "get_availability",
    { section: "weekly", from: null },
    "Show my working hours.",
  );
  assert.deepEqual(beforeTypedApply.data.items, afterAdd.data.items);
  const typedOperation = (await pending()).operationId;
  for (const width of [1440, 375, 320]) {
    await coach.page.setViewportSize({ width, height: 1000 });
    const bounds = await typedDialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await expect(typedApply).toBeVisible();
    await coach.page.screenshot({
      path: path.join(output, `typed-availability-followup-${width}.png`),
    });
  }
  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await typedApply.focus();
  await coach.page.keyboard.press("Enter");
  await expect(typedDialog.getByText("Saved", { exact: true })).toBeVisible();
  await expect.poll(pending, { timeout: 15000 }).toBeNull();
  const afterTypedApply = await invoke(
    "get_availability",
    { section: "weekly", from: null },
    "Show my working hours.",
  );
  assert.deepEqual(
    afterTypedApply.data.items.find((day) => day.weekday === "tuesday").hours,
    [{ location: typedVenueName, hours: ["14:00–18:00"] }],
  );
  for (const day of afterAdd.data.items.filter(
    (day) => day.weekday !== "tuesday",
  ))
    assert.deepEqual(
      afterTypedApply.data.items.find((item) => item.weekday === day.weekday),
      day,
    );
  assert.equal((await act("verify", typedOperation)).value.state, "committed");
  assert.equal((await act("apply", typedOperation)).value.state, "committed");
  assert.equal(
    (
      await invoke(
        "get_availability",
        { section: "weekly", from: null },
        "Show my hours.",
      )
    ).data.revision,
    afterTypedApply.data.revision,
  );
  // Explicit typed choice also wins if the model leaves the field blank or
  // selects another owned record; neither reviewed proposal is applied here.
  for (const proposed of [null, original.id]) {
    const reviewed = await invoke(
      "change_availability",
      {
        ...typedArgs,
        ranges: [{ startHour: 14, endHour: 18, location: proposed }],
      },
      typedReply,
      { apply: false, history: browserMessages[1].slice(0, -1) },
    );
    assert.ok(reviewed.operationId);
    assert.equal(reviewed.data.applyMode, "review");
    assert.match(
      reviewed.data.message,
      /14:00–18:00 at Fictional pilot location/,
    );
    await act("discard", reviewed.operationId);
    await act("ack", reviewed.operationId);
    assert.equal(await pending(), null);
  }
  await coach.page.keyboard.press("Escape");
  await expect(typedDialog).toHaveCount(0);
  await expect(coach.page.locator(".assistant-entry:visible")).toBeFocused();
  await invoke(
    "change_availability",
    {
      ...availabilityArgs,
      weeklyAction: "replace",
      weekdays: [2],
      ranges: [
        { startHour: 10, endHour: 12, location: original.name },
        { startHour: 18, endHour: 19, location: original.name },
      ],
    },
    `Set Tuesday working hours 10:00–12:00 and 18:00–19:00 at ${original.name}.`,
  );
  // MOV-336: deliberately misroute the exact one-off request, then recover
  // through a typed venue reply and a read-before-UUID proposal.
  await invoke(
    "change_availability",
    {
      ...availabilityArgs,
      weeklyAction: "replace",
      weekdays: [5],
      ranges: [{ startHour: 9, endHour: 15, location: original.name }],
    },
    `Set Friday working hours 09:00–15:00 at ${original.name}.`,
  );
  const oneOffBookings =
    await database`select to_jsonb(b) value from app.coach_private_bookings b where coach_profile_id=${coach.profileId}::uuid order by id`;
  const oneOffToday = weekly.data.today;
  const oneOffOffset =
    7 - ((new Date(oneOffToday + "T12:00:00Z").getUTCDay() + 6) % 7) + 4;
  const oneOffDate = new Date(
    Date.parse(oneOffToday + "T12:00:00Z") + oneOffOffset * 86400000,
  )
    .toISOString()
    .slice(0, 10);
  const oneOffText =
    "lets set my working hours for friday next week from 3pm until 6pm. but only that particular week";
  const oneOffArgs = {
    ...availabilityArgs,
    mode: "custom",
    weeklyAction: null,
    weekdays: [],
    dates: [oneOffDate],
    ranges: [{ startHour: 15, endHour: 18, location: null }],
  };
  const oneOffWeekly = await invoke(
    "get_availability",
    { section: "weekly", from: null },
    "Show my recurring working hours.",
  );
  const oneOffBefore = await invoke(
    "get_availability",
    { section: "dates", from: oneOffDate },
    "Show my working hours on friday.",
  );
  const initialHistory = [
    { role: "user", text: "show me my working hours on friday" },
  ];
  for (const [name, args] of [
    ["get_assistant_help", { section: "session-types" }],
    ["list_session_types", { offset: 0 }],
    ["change_session_type", typeArgs],
  ]) {
    const safeHelp = await invoke(name, args, oneOffText, {
      apply: false,
      history: initialHistory,
    });
    assert.equal(safeHelp.operationId, undefined);
    assert.match(
      safeHelp.data.message,
      new RegExp(`Which training location.*${oneOffDate} 15:00–18:00`),
    );
    assert.doesNotMatch(safeHelp.data.message, /session type|catalog|default/i);
    assert.equal(await pending(), null);
  }
  for (const args of [
    {
      ...oneOffArgs,
      mode: "weekly",
      weeklyAction: "replace",
      weekdays: [5],
      dates: [],
    },
    {
      ...oneOffArgs,
      dates: [
        oneOffDate,
        new Date(Date.parse(oneOffDate + "T12:00:00Z") + 86400000)
          .toISOString()
          .slice(0, 10),
      ],
    },
  ]) {
    const refused = await invoke("change_availability", args, oneOffText, {
      apply: false,
    });
    assert.equal(refused.operationId, undefined);
    assert.match(
      refused.data.message,
      /date-specific change for exactly those dates/,
    );
    assert.equal(await pending(), null);
  }
  await coach.page.goto(base + "/coach", { waitUntil: "networkidle" });
  await control({
    tool: {
      name: "get_availability",
      args: { section: "dates", from: oneOffDate },
    },
  });
  await coach.page.locator(".assistant-entry:visible").click();
  const oneOffDialog = coach.page.getByRole("dialog", {
    name: "Coach assistant",
  });
  const oneOffComposer = oneOffDialog.getByRole("textbox", {
    name: "Message your assistant",
  });
  await oneOffComposer.fill("show me my working hours on friday");
  await coach.page.keyboard.press("Enter");
  await expect(oneOffDialog).toContainText(`Date overrides from ${oneOffDate}`);
  await control({
    tool: { name: "get_assistant_help", args: { section: "session-types" } },
  });
  await oneOffComposer.fill(oneOffText);
  await coach.page.keyboard.press("Enter");
  await expect(oneOffDialog).toContainText(
    `Which training location should I use for ${oneOffDate} 15:00–18:00`,
  );
  await expect(oneOffDialog).not.toContainText("Starter defaults");
  await control({
    tools: [
      {
        name: "get_availability",
        args: { section: "dates", from: oneOffDate },
      },
      {
        name: "change_availability",
        args: {
          ...oneOffArgs,
          ranges: [{ startHour: 15, endHour: 18, location: typedVenueId }],
        },
      },
    ],
  });
  await oneOffComposer.fill(typedReply);
  await coach.page.keyboard.press("Enter");
  const oneOffApply = oneOffDialog.getByRole("button", {
    name: "Apply this change",
  });
  const oneOffSummary = `Replace date hours only on ${oneOffDate} with 15:00–18:00 at Fictional pilot location`;
  await expect(oneOffApply).toBeVisible();
  await expect(oneOffDialog).toContainText(oneOffSummary);
  await expect(oneOffDialog).toContainText(
    "Recurring weekly hours, other dates and confirmed sessions stay unchanged.",
  );
  await expect(oneOffDialog).not.toContainText(typedVenueId);
  const oneOffOperation = (await pending()).operationId;
  assert.deepEqual(
    (
      await invoke(
        "get_availability",
        { section: "dates", from: oneOffDate },
        "Show date hours.",
      )
    ).data.items,
    oneOffBefore.data.items,
  );
  for (const width of [1440, 375, 320]) {
    await coach.page.setViewportSize({ width, height: 1000 });
    const bounds = await oneOffDialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await expect(oneOffApply).toBeVisible();
    await coach.page.screenshot({
      path: path.join(output, `one-off-friday-review-${width}.png`),
    });
  }
  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await oneOffApply.focus();
  await coach.page.keyboard.press("Enter");
  await expect(oneOffDialog.getByText("Saved", { exact: true })).toBeVisible();
  await expect(oneOffDialog).toContainText(oneOffSummary);
  await expect.poll(pending, { timeout: 15000 }).toBeNull();
  const oneOffReceipt = (await act("verify", oneOffOperation)).value;
  assert.equal(oneOffReceipt.state, "committed");
  assert.deepEqual((await act("apply", oneOffOperation)).value, oneOffReceipt);
  const oneOffAfter = await invoke(
    "get_availability",
    { section: "dates", from: oneOffDate },
    "Show date hours.",
  );
  assert.deepEqual(
    oneOffAfter.data.items.filter((d) => d.date !== oneOffDate),
    oneOffBefore.data.items.filter((d) => d.date !== oneOffDate),
  );
  const oneOffSaved = oneOffAfter.data.items.find((d) => d.date === oneOffDate);
  assert.equal(oneOffSaved.mode, "custom");
  assert.deepEqual(oneOffSaved.hours, [
    { location: typedVenueName, hours: ["15:00–18:00"] },
  ]);
  assert.deepEqual(
    (
      await invoke(
        "get_availability",
        { section: "weekly", from: null },
        "Show recurring hours.",
      )
    ).data.items,
    oneOffWeekly.data.items,
  );
  assert.deepEqual(
    await database`select to_jsonb(b) value from app.coach_private_bookings b where coach_profile_id=${coach.profileId}::uuid order by id`,
    oneOffBookings,
  );
  await coach.page.keyboard.press("Escape");
  await expect(coach.page.locator(".assistant-entry:visible")).toBeFocused();
  await invoke(
    "change_availability",
    { ...oneOffArgs, mode: "restore", ranges: [] },
    `Restore weekly hours only on ${oneOffDate}.`,
  );
  pass(
    "one-off Friday help remains availability despite wrong help/read/preparation selection; weekly/extra-date mistakes do not bind; typed UUID proposal requires Apply, names exact date/range/venue at1440/375/320, preserves recurring/neighbor dates and retries",
  );

  await invoke(
    "change_location",
    {
      ...locationArgs,
      action: "deactivate",
      target: typedVenueName,
      publicName: null,
      label: null,
      latitude: null,
      longitude: null,
      replacement: null,
    },
    `Deactivate location ${typedVenueName}.`,
  );
  pass(
    "exact typed venue follow-up survives visible-question history and read-before-model-UUID proposal; Tuesday14–18 review/Apply, no pre-Apply write, other-day preservation and duplicate recovery",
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
  // MOV-338: verified address search/selection uses existing canonical location
  // commands; the booked target keeps its captured historical venue.
  const addressName = "Chat Address Studio";
  const forwardQuery = "Spandauer Straße 4, Berlin";
  const createAddressArgs = {
    action: "create",
    target: null,
    publicName: addressName,
    address: forwardQuery,
  };
  const selectedAddressArgs = {
    action: "create",
    target: null,
    publicName: null,
    address: null,
  };
  const choiceText = (choice) =>
    `Use the exact record ${choice.id} for the previous requested change.\nVerified address choice: ${choice.addressProof}`;
  const locationRows = async () =>
    await database`select to_jsonb(l) value from app.coach_training_locations l where profile_id=${coach.profileId}::uuid order by id`;
  const journalCount = async () =>
    (
      await database`select count(*)::int n from app.assistant_coach_commands where profile_id=${coach.profileId}::uuid`
    )[0].n;
  // Prior deactivation cases deliberately leave one active venue. This
  // regression needs the user's two-location clarification context.
  await invoke(
    "change_location",
    {
      ...locationArgs,
      publicName: "Clarification Context Studio",
      label: "Berlin context venue",
      latitude: 52.54,
      longitude: 13.43,
    },
    "Create location Clarification Context Studio at Berlin context venue, 52.54, 13.43.",
  );
  const beforeAddressRows = await locationRows(),
    beforeAddressJournals = await journalCount();
  await control({ addressSearchMode: "ambiguous" });
  const providerCalls = async () =>
    (
      await (
        await coach.context.request.get(base + "/api/qa-assistant", {
          headers: { "x-qa-assistant": fixture.controlSecret },
        })
      ).json()
    ).calls;
  const addressMessages = [];
  const captureAddress = (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/assistant"
    )
      addressMessages.push(request.postDataJSON().messages);
  };
  coach.page.on("request", captureAddress);
  await coach.page.goto(base + "/coach", { waitUntil: "networkidle" });
  await control({
    tool: { name: "change_location_address", args: createAddressArgs },
  });
  await coach.page.locator(".assistant-entry:visible").click();
  const addressEditDialog = coach.page.getByRole("dialog", {
    name: "Coach assistant",
  });
  const addressEditComposer = addressEditDialog.getByRole("textbox", {
    name: "Message your assistant",
  });
  await control({
    tool: { name: "get_assistant_help", args: { section: "availability" } },
  });
  await addressEditComposer.fill(
    "Set Friday working hours from 12pm until 2pm.",
  );
  await coach.page.keyboard.press("Enter");
  await expect(addressEditDialog).toContainText(
    "Which training location should I use for",
  );
  await control({
    tool: { name: "change_location_address", args: createAddressArgs },
  });
  await addressEditComposer.fill(
    `I’d like a new training location named ${addressName} at ${forwardQuery}.`,
  );
  await coach.page.keyboard.press("Enter");
  await expect(addressEditDialog).toContainText("Choose the matching address");
  await expect(
    addressEditDialog.getByRole("link", { name: "View this pin on map" }),
  ).toHaveCount(2);
  assert.deepEqual(await locationRows(), beforeAddressRows);
  assert.equal(await journalCount(), beforeAddressJournals);
  assert.equal(await pending(), null);
  for (const width of [1440, 375, 320]) {
    await coach.page.setViewportSize({ width, height: 1000 });
    const bounds = await addressEditDialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await coach.page.screenshot({
      path: path.join(output, `address-search-choices-${width}.png`),
    });
  }
  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  // A deliberately wrong model response must never be consumed for this explicit choice.
  await control({
    tool: { name: "get_assistant_help", args: { section: "availability" } },
  });
  const callsBeforeChoice = await providerCalls();
  const venueQuestionsBeforeChoice = await addressEditDialog
    .getByText(/^Which training location should I use for/)
    .count();
  const chosenAddress = addressEditDialog.getByRole("button", {
    name: /^Use Spandauer Straße 4, 10178 Berlin, Germany/,
  });
  await chosenAddress.focus();
  await coach.page.keyboard.press("Enter");
  const addressApply = addressEditDialog.getByRole("button", {
    name: "Apply this change",
  });
  await expect(addressApply).toBeVisible();
  await expect(addressEditDialog).toContainText(
    `Create location “${addressName}” at Spandauer Straße 4`,
  );
  await expect(
    addressEditDialog.getByRole("link", { name: "View selected pin on map" }),
  ).toHaveAttribute(
    "href",
    /https:\/\/www\.openstreetmap\.org\/\?mlat=52\.52&mlon=13\.41/,
  );
  assert.deepEqual(await locationRows(), beforeAddressRows);
  assert.equal(addressMessages.length, 3);
  assert.match(addressMessages[2].at(-1).text, /Verified address choice:/);
  assert.ok(
    addressMessages[2].some((message) => /12pm until 2pm/.test(message.text)),
  );
  assert.equal(await providerCalls(), callsBeforeChoice);
  assert.equal(
    await addressEditDialog
      .getByText(/^Which training location should I use for/)
      .count(),
    venueQuestionsBeforeChoice,
  );
  await expect(addressEditDialog).not.toContainText("Verified address choice:");
  const createAddressOperation = (await pending()).operationId;
  for (const width of [1440, 375, 320]) {
    await coach.page.setViewportSize({ width, height: 1000 });
    await expect(addressApply).toBeVisible();
    await coach.page.screenshot({
      path: path.join(output, `address-create-review-${width}.png`),
    });
  }
  await coach.page.setViewportSize({ width: 1440, height: 1000 });
  await addressApply.focus();
  await coach.page.keyboard.press("Enter");
  await expect(
    addressEditDialog.getByText("Saved", { exact: true }),
  ).toBeVisible();
  await expect.poll(pending).toBeNull();
  coach.page.off("request", captureAddress);
  const [createdAddressRow] =
    await database`select * from app.coach_training_locations where profile_id=${coach.profileId}::uuid and public_name=${addressName}`;
  assert.equal(
    createdAddressRow.public_location_label,
    "Spandauer Straße 4, 10178 Berlin, Germany",
  );
  assert.equal(Number(createdAddressRow.latitude), 52.52);
  assert.equal(Number(createdAddressRow.longitude), 13.41);
  assert.equal(createdAddressRow.location_source, "permanent-geocoding");
  assert.equal(createdAddressRow.location_provider, "geoapify");
  const addressReceipt = (await act("verify", createAddressOperation)).value;
  assert.equal(addressReceipt.state, "committed");
  assert.deepEqual(
    (await act("apply", createAddressOperation)).value,
    addressReceipt,
  );
  assert.equal(
    (
      await database`select count(*)::int n from app.coach_training_locations where profile_id=${coach.profileId}::uuid and public_name=${addressName}`
    )[0].n,
    1,
  );
  await coach.page.keyboard.press("Escape");
  await expect(coach.page.locator(".assistant-entry:visible")).toBeFocused();
  await control({ addressSearchMode: "ok" });
  const draftArgs = {
    ...createAddressArgs,
    publicName: "Address Candidate Studio",
  };
  for (const [args, text, pattern] of [
    [
      { ...createAddressArgs, publicName: null },
      `Add a new training location at ${forwardQuery}.`,
      /name/,
    ],
    [
      {
        ...createAddressArgs,
        publicName: "Address Candidate Studio",
        address: null,
      },
      "Add a new training location named Address Candidate Studio.",
      /street address/,
    ],
    [
      { ...createAddressArgs, action: "update", publicName: null },
      `Change the address to ${forwardQuery}.`,
      /Which saved training location/,
    ],
  ]) {
    const missing = await invoke("change_location_address", args, text, {
      apply: false,
    });
    assert.equal(missing.operationId, undefined);
    assert.match(missing.data.message, pattern);
    assert.equal(await pending(), null);
  }
  const targetQuestion = await invoke(
    "change_location_address",
    { ...createAddressArgs, action: "update", publicName: null },
    `Change the address to ${forwardQuery}.`,
    { apply: false },
  );
  const namedTargetReply = await invoke(
    "change_location_address",
    {
      ...createAddressArgs,
      action: "update",
      target: original.id,
      publicName: null,
    },
    `Use ${original.name} for that change.`,
    {
      apply: false,
      history: [
        { role: "user", text: `Change the address to ${forwardQuery}.` },
        { role: "assistant", text: targetQuestion.data.message },
      ],
    },
  );
  assert.equal(namedTargetReply.operationId, undefined);
  assert.ok(
    namedTargetReply.data.choices?.[0]?.addressProof,
    JSON.stringify(namedTargetReply),
  );
  const sameFamilySearch = await invoke(
    "change_location",
    {
      ...locationArgs,
      publicName: "Address Candidate Studio",
      label: forwardQuery,
      latitude: null,
      longitude: null,
    },
    `Add training location Address Candidate Studio at ${forwardQuery}.`,
    { apply: false },
  );
  assert.equal(sameFamilySearch.operationId, undefined);
  assert.ok(
    sameFamilySearch.data.choices?.[0]?.addressProof,
    JSON.stringify(sameFamilySearch),
  );
  const draftSearch = await invoke(
    "change_location_address",
    draftArgs,
    `Add training location Address Candidate Studio at ${forwardQuery}.`,
    { apply: false },
  );
  assert.equal(draftSearch.operationId, undefined);
  assert.ok(draftSearch.data.choices?.length, JSON.stringify(draftSearch));
  const draftChoice = draftSearch.data.choices[0];
  const [encoded, signature] = draftChoice.addressProof.split(".");
  const forged = {
    ...draftChoice,
    addressProof:
      (encoded[0] === "A" ? "B" : "A") + encoded.slice(1) + "." + signature,
  };
  for (const invalidChoice of [forged, { ...draftChoice, id: randomUUID() }]) {
    const result = await invoke(
      "change_location_address",
      selectedAddressArgs,
      choiceText(invalidChoice),
      { apply: false },
    );
    assert.equal(result.operationId, undefined);
    assert.match(result.data.message, /expired|no longer valid/);
  }
  const oldChoice = await invoke(
    "change_location_address",
    selectedAddressArgs,
    choiceText(draftChoice),
    {
      apply: false,
      history: [
        {
          role: "user",
          text: `Add training location Address Candidate Studio at ${forwardQuery}.`,
        },
        { role: "user", text: "Never mind, don't save that." },
      ],
    },
  );
  assert.equal(oldChoice.operationId, undefined);
  assert.match(oldChoice.data.message, /older request/);
  const wrongFamily = await invoke(
    "change_session_type",
    typeArgs,
    choiceText(draftChoice),
    { apply: false },
  );
  assert.equal(wrongFamily.operationId, undefined);
  assert.match(wrongFamily.data.message, /older request/);
  const wrongAction = await invoke(
    "change_location_address",
    { ...selectedAddressArgs, action: "update" },
    choiceText(draftChoice),
    { apply: false },
  );
  assert.equal(wrongAction.operationId, undefined);
  const questionAddress = await invoke(
    "change_location_address",
    draftArgs,
    `What would happen if I added Address Candidate Studio at ${forwardQuery}?`,
    { apply: false },
  );
  assert.equal(questionAddress.operationId, undefined);
  const mistakenCreate = await invoke(
    "change_location_address",
    draftArgs,
    `Change ${addressName} address to ${forwardQuery}.`,
    { apply: false },
  );
  assert.equal(mistakenCreate.operationId, undefined);
  assert.match(
    mistakenCreate.data.message,
    /adding a new|changing an existing/,
  );
  const deniedChoice = await athlete.context.request.post(
    base + "/api/assistant",
    {
      headers: { origin: base },
      data: {
        scope,
        turnId: randomUUID(),
        channel: "chat",
        view: "coach",
        context: "general",
        messages: [{ role: "user", text: choiceText(draftChoice) }],
      },
    },
  );
  assert.equal(deniedChoice.status(), 403);
  const staleSearch = await invoke(
    "change_location_address",
    {
      action: "update",
      target: addressName,
      publicName: null,
      address: "Prenzlauer Allee 11, Berlin",
    },
    `Change the address of ${addressName} to Prenzlauer Allee 11, Berlin.`,
    { apply: false },
  );
  await invoke(
    "change_location",
    {
      ...locationArgs,
      action: "update",
      target: addressName,
      publicName: addressName + " Current",
      label: null,
      latitude: null,
      longitude: null,
    },
    `Rename location ${addressName} to ${addressName} Current.`,
  );
  const staleChoice = await invoke(
    "change_location_address",
    { ...selectedAddressArgs, action: "update" },
    choiceText(staleSearch.data.choices[0]),
    {
      apply: false,
      history: [
        {
          role: "user",
          text: `Change the address of ${addressName} to Prenzlauer Allee 11, Berlin.`,
        },
      ],
    },
  );
  assert.equal(staleChoice.state, "conflict");
  assert.equal(staleChoice.operationId, undefined);
  assert.equal(await pending(), null);
  for (const mode of ["empty", "unavailable", "unconfigured"]) {
    await control({ addressSearchMode: mode });
    const result = await invoke(
      "change_location_address",
      draftArgs,
      `Add location Address Candidate Studio at ${forwardQuery}.`,
      { apply: false },
    );
    assert.equal(result.operationId, undefined);
    assert.equal(await pending(), null);
    assert.match(result.data.message, /No street address|unavailable/);
  }
  await control({ addressSearchMode: "ok" });
  const updateAddressArgs = {
    action: "update",
    target: original.name,
    publicName: null,
    address: "Prenzlauer Allee 11, Berlin",
  };
  const oldBookedLocation = (
    await database`select to_jsonb(l) value from app.coach_training_locations l where id=${original.id}::uuid`
  )[0].value;
  await invoke(
    "change_session_type",
    {
      ...typeArgs,
      name: "Shared Address Default",
      durationMinutes: 60,
      defaultLocation: original.name,
    },
    `Create a 60 minute private session type named Shared Address Default with default location ${original.name}.`,
  );
  const separateName = "Separate Address Studio";
  await invoke(
    "change_location",
    {
      ...locationArgs,
      publicName: separateName,
      label: oldBookedLocation.public_location_label,
      latitude: Number(oldBookedLocation.latitude),
      longitude: Number(oldBookedLocation.longitude),
    },
    `Create location ${separateName} at ${oldBookedLocation.public_location_label}, ${oldBookedLocation.latitude}, ${oldBookedLocation.longitude}.`,
  );
  const locationReferences = async () => ({
    overrides:
      await database`select to_jsonb(o) value from app.coach_availability_date_overrides o where profile_id=${coach.profileId}::uuid order by local_date`,
    rules:
      await database`select to_jsonb(r) value from app.coach_availability_rules r where profile_id=${coach.profileId}::uuid order by id`,
    types:
      await database`select to_jsonb(t) value from app.coach_session_types t where coach_profile_id=${coach.profileId}::uuid order by id`,
  });
  const referencesBeforeAddress = await locationReferences();
  assert.ok(
    referencesBeforeAddress.rules.some(
      (r) => r.value.coach_training_location_id === original.id,
    ),
  );
  assert.ok(
    referencesBeforeAddress.types.some(
      (r) => r.value.default_location_id === original.id,
    ),
  );
  const otherLocationsBeforeAddress = (await locationRows()).filter(
    (r) => r.value.id !== original.id,
  );

  await coach.page.goto(base + "/coach", { waitUntil: "networkidle" });
  await control({
    tool: { name: "change_location_address", args: updateAddressArgs },
  });
  await coach.page.locator(".assistant-entry:visible").click();
  await addressEditComposer.fill(
    `Add an address to ${original.name}: Prenzlauer Allee 11, Berlin.`,
  );
  await coach.page.keyboard.press("Enter");
  await expect(addressEditDialog).toContainText("Choose the matching address");
  await control({
    tool: {
      name: "change_availability",
      args: {
        mode: "weekly",
        weeklyAction: "replace",
        weekdays: [5],
        dates: [],
        ranges: [{ startHour: 12, endHour: 14, location: null }],
      },
    },
  });
  const callsBeforeEditChoice = await providerCalls();
  await addressEditDialog
    .getByRole("button", { name: /^Use Prenzlauer Allee 11/ })
    .click();
  await expect(addressApply).toBeVisible();
  assert.equal(await providerCalls(), callsBeforeEditChoice);
  await expect(addressEditDialog).toContainText(
    "Working-hours rules and session-type defaults keep using this saved location.",
  );
  const editAddressOperation = (await pending()).operationId;
  assert.deepEqual(
    (
      await database`select to_jsonb(l) value from app.coach_training_locations l where id=${original.id}::uuid`
    )[0].value,
    oldBookedLocation,
  );
  assert.deepEqual(await snapshot(), beforeBooking);
  await coach.page.reload({ waitUntil: "networkidle" });
  await coach.page.locator(".assistant-entry:visible").click();
  await expect(addressEditDialog).toContainText(
    "Selected map pin: 52.53, 13.42",
  );
  await expect(
    addressEditDialog.getByRole("link", { name: "View selected pin on map" }),
  ).toHaveAttribute("href", /mlat=52\.53&mlon=13\.42/);
  await addressEditDialog
    .getByRole("button", { name: "Retry same change" })
    .focus();
  await coach.page.keyboard.press("Enter");
  await expect(
    addressEditDialog.getByText("Saved", { exact: true }),
  ).toBeVisible();
  await expect.poll(pending).toBeNull();
  const [editedAddressRow] =
    await database`select * from app.coach_training_locations where id=${original.id}::uuid`;
  assert.equal(editedAddressRow.public_name, original.name);
  assert.equal(editedAddressRow.id, original.id);
  assert.deepEqual(await locationReferences(), referencesBeforeAddress);
  assert.deepEqual(
    (await locationRows()).filter((r) => r.value.id !== original.id),
    otherLocationsBeforeAddress,
  );
  assert.equal(
    editedAddressRow.public_location_label,
    "Prenzlauer Allee 11, 10405 Berlin, Germany",
  );
  assert.equal(Number(editedAddressRow.latitude), 52.53);
  assert.equal(Number(editedAddressRow.longitude), 13.42);
  assert.deepEqual(await snapshot(), beforeBooking);
  const editReceipt = (await act("verify", editAddressOperation)).value;
  assert.deepEqual(
    (await act("apply", editAddressOperation)).value,
    editReceipt,
  );
  await coach.page.keyboard.press("Escape");
  await invoke(
    "change_location",
    {
      ...locationArgs,
      action: "update",
      target: original.name,
      publicName: null,
      label: null,
      gym: original.name,
      latitude: null,
      longitude: null,
    },
    `Update location ${original.name} using the saved gym ${original.name}.`,
  );
  assert.deepEqual(await snapshot(), beforeBooking);
  pass(
    "address create/edit search→deterministic choice despite old hours/wrong model tool→review/Apply, no choice inference or early writes, unchanged shared references/other saved locations, map links1440/375/320, hidden proof/forged/foreign/stale guards, provider failures, exact retry/reload and booked-venue preservation",
  );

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
  if (voice) {
    assert.deepEqual(
      [...voiceTools].sort(),
      [
        "get_assistant_help",
        "get_availability",
        "list_session_types",
        "list_locations",
        "get_location_addresses",
        "list_external_athletes",
        "get_external_athlete",
        "change_location_address",
        "change_availability",
        "change_session_type",
        "change_location",
        "change_external_athlete",
        "change_external_invitation",
      ].sort(),
    );
    const totals = await voice.counters();
    assert.ok(totals.settlements >= voiceTools.size);
    assert.equal(totals.unknowns, 2);
    pass(
      "all13 Stage1 tools accept authenticated transcribed text with channel=voice; shared Apply/verify/retry, invitation and address-choice regressions retain canonical outcomes",
    );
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
