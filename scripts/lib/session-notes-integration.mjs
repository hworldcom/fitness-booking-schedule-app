// Actual production routes/Auth/SQL, only in the disposable MOV-19 stack.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { expect as baseExpect } from "@playwright/test";
const expect = baseExpect.configure({ timeout: 20000 });
export async function rehearseSessionNotes({
  base,
  database,
  person,
  stranger,
  output,
  pass,
}) {
  assert.equal(base, "http://localhost:3169");
  const coach = await person("QA Notes Coach"),
    athlete = await person("QA Notes Athlete");
  async function raw(a, query, args = []) {
    return database.begin(async (tx) => {
      await tx.unsafe("set local role app_runtime");
      await tx`select set_config('app.current_auth_user_id',${a.authId},true),set_config('app.current_profile_id',${a.profileId},true),set_config('app.current_run_id',${a.runId},true),set_config('app.current_run_role','member',true)`;
      return tx.unsafe(query, args);
    });
  }
  await raw(coach, "select app.submit_owned_coach_application()");
  await raw(
    coach,
    "select app.save_owned_coach_application_contact(0,$1::jsonb)",
    [
      {
        phoneNumber: "+4915112345678",
        instagramUrl: null,
        facebookUrl: null,
        linkedinUrl: null,
      },
    ],
  );
  await raw(
    coach,
    "select app.upsert_owned_coach_profile('Notes integration coach','Focused boxing practice with clear session plans and constructive feedback for every athlete.',array['Boxing'],'Europe/Berlin','hidden','40000000-0000-4000-8000-000000000001'::uuid,null,null,null,null,null)",
  );
  await database`select app.review_coach_application(${coach.profileId}::uuid,'pending','approved','Isolated notes browser fixture','movnotes','movx-identity-application-v1')`;
  await database`update app.coach_profiles set visibility='visible' where profile_id=${coach.profileId}::uuid`;
  async function booking(n) {
    const [slot] = await raw(
      coach,
      `select app.create_owned_coach_availability((date_trunc('day',statement_timestamp())+interval '${n} days 14 hours') at time zone 'Europe/Berlin',60) id`,
    );
    const [request] = await raw(
      athlete,
      "select * from app.create_coach_booking_request($1::uuid)",
      [slot.id],
    );
    const [b] = await raw(
      coach,
      "select * from app.accept_coach_booking_request($1::uuid)",
      [request.request_id],
    );
    return b.booking_id;
  }
  const id = await booking(3),
    replacement = await booking(4);
  const scopes = new Map();
  async function scope(a) {
    if (!scopes.has(a)) {
      const actor = await (
        await a.page.request.get(base + "/api/auth/actor")
      ).json();
      assert.equal(actor.status, "authorized");
      scopes.set(a, `${actor.demoRun.slug}:${actor.profile.slug}`);
    }
    return scopes.get(a);
  }
  async function api(a, command) {
    return a.page.evaluate(
      async ({ command, scope }) => {
        const r = await fetch("/api/session-notes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ command, scope }),
        });
        return { http: r.status, body: await r.json() };
      },
      { command, scope: await scope(a) },
    );
  }
  const read = (a = athlete, kind = "plan") =>
    api(a, { action: "read", args: { bookingId: id, kind } });
  const retired = {
    bookingId: id,
    kind: "shared",
    operationId: randomUUID(),
    revision: 0,
    body: "Retained shared note",
    videos: [
      {
        label: "Retired practice reference",
        url: "https://www.instagram.com/reel/Practice_123/",
      },
    ],
  };
  // Model rows retained from before retirement in the disposable fixture DB.
  const retiredNote = { id: randomUUID(), revision: 1 };
  await database.begin(async (tx) => {
    await tx`insert into app.session_note_entries
      (id,booking_id,kind,author_id,body,videos,revision)
      values(${retiredNote.id}::uuid,${id}::uuid,'shared',${athlete.profileId}::uuid,
        ${retired.body},${tx.json(retired.videos)},${retiredNote.revision})`;
    await tx`insert into app.session_note_operations
      (booking_id,actor_id,kind,operation_id,payload,result)
      values(${id}::uuid,${athlete.profileId}::uuid,'shared',
        ${retired.operationId}::uuid,${tx.json(retired)},${tx.json(retiredNote)})`;
  });
  for (const actor of [coach, athlete]) {
    assert.equal((await read(actor, "shared")).http, 400);
    assert.equal(
      (await api(actor, { action: "save", args: retired })).http,
      400,
    );
    assert.equal(
      (
        await api(actor, {
          action: "save",
          args: { ...retired, operationId: randomUUID() },
        })
      ).http,
      400,
    );
  }
  const [messageBefore] =
    await database`select count(*)::int count from app.message_entries`;
  const page = coach.page;
  await page.goto(base + `/coach/sessions/${id}`);
  const notes = page.getByRole("region", { name: "Session notes and videos" });
  await notes.getByRole("button", { name: "Add a plan", exact: true }).click();
  await page
    .getByLabel("Training plan", { exact: true })
    .fill("Footwork, distance and relaxed shoulders.");
  await page
    .getByRole("button", { name: "Add video link", exact: true })
    .click();
  await page
    .getByLabel("Video title", { exact: true })
    .fill("Footwork reference");
  await page
    .getByLabel("YouTube or Instagram URL", { exact: true })
    .fill("https://youtu.be/M7lc1UVf-VE?si=tracking");
  await page.getByRole("button", { name: "Save plan", exact: true }).click();
  await expect(
    notes.getByText("Footwork, distance and relaxed shoulders.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    notes.getByRole("button", { name: "Add a note", exact: true }),
  ).toHaveCount(0);
  await notes
    .getByRole("button", { name: "My private notes", exact: true })
    .click();
  await notes.getByRole("button", { name: "Add a note", exact: true }).click();
  await page
    .getByLabel("Your note", { exact: true })
    .fill("Private coach preparation must never reach athlete JSON");
  const attempts = [];
  await page.route("**/api/session-notes", async (route) => {
    const { command } = route.request().postDataJSON();
    if (command.action === "save") {
      attempts.push(command);
      if (attempts.length === 1) {
        assert.equal((await route.fetch()).status(), 200);
        await route.abort("failed");
        return;
      }
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(notes.getByRole("alert")).toContainText("Retry the same save");
  await notes
    .getByRole("button", { name: "Retry same save", exact: true })
    .click();
  await expect(
    notes.getByText("Private coach preparation must never reach athlete JSON", {
      exact: true,
    }),
  ).toBeVisible();
  await page.unroute("**/api/session-notes");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  const [savedCount] =
    await database`select count(*)::int count from app.session_note_operations where operation_id=${attempts[0].args.operationId}::uuid`;
  assert.equal(savedCount.count, 1);
  const privateRead = await read(coach, "private");
  assert.equal(privateRead.http, 200);
  assert.equal(privateRead.body.value.total, 1);
  const coachNote = privateRead.body.value.entries[0];
  const privateId = coachNote.id;
  for (const actor of [coach, athlete]) {
    const response = await read(actor);
    assert.equal(response.http, 200);
    const plan = response.body.value;
    assert.equal(plan.canWrite, actor === coach);
    assert.equal(plan.plan.body, "Footwork, distance and relaxed shoulders.");
    assert.equal(plan.plan.videos[0].label, "Footwork reference");
    for (const key of ["entries", "total", "next"])
      assert.equal(Object.hasOwn(plan, key), false);
    const serialized = JSON.stringify(plan);
    for (const content of [
      privateId,
      coachNote.body,
      retiredNote.id,
      retired.body,
      retired.videos[0].url,
    ])
      assert.ok(!serialized.includes(content));
  }
  assert.equal((await read(athlete, "private")).http, 403);
  assert.equal((await read(stranger)).http, 403);
  const [retained] =
    await database`select body, videos, revision from app.session_note_entries where id=${retiredNote.id}::uuid`;
  assert.deepEqual(retained, {
    body: retired.body,
    videos: retired.videos,
    revision: 1,
  });
  const [{ count: retainedCount }] =
    await database`select count(*)::int count from app.session_note_entries where booking_id=${id}::uuid and kind='shared'`;
  assert.equal(retainedCount, 1);
  await athlete.page.goto(base + `/sessions/${id}`);
  const athleteNotes = athlete.page.getByRole("region", {
    name: "Session notes and videos",
  });
  await expect(
    athleteNotes.getByText("Footwork, distance and relaxed shoulders.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    athleteNotes.getByRole("button", { name: "My private notes", exact: true }),
  ).toHaveCount(0);
  await expect(
    athleteNotes.getByRole("button", { name: "Edit plan", exact: true }),
  ).toHaveCount(0);
  await expect(
    athleteNotes.getByRole("button", { name: "Add a note", exact: true }),
  ).toHaveCount(0);
  await expect(
    athleteNotes.getByText(retired.body, { exact: true }),
  ).toHaveCount(0);
  await notes.getByRole("button", { name: "Edit note", exact: true }).click();
  await page
    .getByLabel("Your note", { exact: true })
    .fill("My retained stale draft");
  assert.equal(
    (
      await api(coach, {
        action: "save",
        args: {
          bookingId: id,
          kind: "private",
          entryId: privateId,
          operationId: randomUUID(),
          revision: coachNote.revision,
          body: "Latest saved in another tab",
          videos: coachNote.videos,
        },
      })
    ).http,
    200,
  );
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(page.getByLabel("Your note", { exact: true })).toHaveValue(
    "My retained stale draft",
  );
  await expect(page.locator(".note-conflict")).toContainText(
    "Latest saved in another tab",
  );
  await page
    .getByRole("button", {
      name: "Replace my draft with saved version",
      exact: true,
    })
    .click();
  await expect(page.getByLabel("Your note", { exact: true })).toHaveValue(
    "Latest saved in another tab",
  );
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const nextPlan = await api(athlete, {
    action: "read",
    args: { bookingId: replacement, kind: "plan" },
  });
  assert.equal(nextPlan.http, 200);
  assert.equal(nextPlan.body.value.plan, null);
  const [messageAfter] =
    await database`select count(*)::int count from app.message_entries`;
  assert.equal(
    messageAfter.count,
    messageBefore.count,
    "Note saves create no Messages/unread events",
  );
  pass(
    "real booking plans and coach-private notes preserve their permissions, revisions and retry behavior; historical shared rows stay stored and outside the app response",
  );
  for (const width of [1440, 430, 375, 320]) {
    await athlete.page.setViewportSize({
      width,
      height: width === 1440 ? 1000 : 850,
    });
    await athlete.page.goto(base + `/sessions/${id}`);
    await expect(
      athleteNotes.getByText("Footwork, distance and relaxed shoulders.", {
        exact: true,
      }),
    ).toBeVisible();
    assert.equal(
      await athlete.page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      ),
      false,
    );
    await athlete.page.screenshot({
      path: path.join(output, `session-notes-athlete-${width}.png`),
      fullPage: true,
    });
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 850 });
    await page.goto(base + `/coach/sessions/${id}`);
    await notes
      .getByRole("button", { name: "My private notes", exact: true })
      .click();
    await expect(
      notes.getByText("Latest saved in another tab", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(output, `session-notes-coach-private-${width}.png`),
      fullPage: true,
    });
  }
  await raw(athlete, "select app.cancel_direct_private_booking($1::uuid)", [
    id,
  ]);
  await athlete.page.goto(base + `/sessions/${id}`);
  await expect(
    athleteNotes.getByText("These notes are read-only.", { exact: false }),
  ).toBeVisible();
  await expect(
    athleteNotes.getByRole("button", { name: "Add a note", exact: true }),
  ).toHaveCount(0);
  await expect(
    athleteNotes.getByText("Footwork, distance and relaxed shoulders.", {
      exact: true,
    }),
  ).toBeVisible();
  pass(
    "real original-booking notes remain readable after cancellation; desktop/430/375/320 layouts have no overflow and private sections stay coach-only",
  );
  await coach.context.close();
  await athlete.context.close();
}
