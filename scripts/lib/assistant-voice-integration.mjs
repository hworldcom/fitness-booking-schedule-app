// MOV-305: actual disposable Auth/API/SQL and browser capture; provider wire
// and local speech are explicit fixtures. No live speech-quality claim.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { instrumentVoicePage } from "./assistant-voice-ui.mjs";

export async function rehearseVoiceIntegration({
  base,
  coach,
  athlete,
  database,
  scope,
  control,
  pass,
  output,
}) {
  const wav = Buffer.alloc(44 + 32000);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(32000, 40);
  const post = (
    person = coach,
    id = randomUUID(),
    bytes = wav,
    origin = base,
  ) =>
    person.context.request.post(base + "/api/assistant/voice", {
      headers: {
        origin,
        "content-type": "audio/wav",
        "x-assistant-scope": scope,
        "x-assistant-request": id,
      },
      data: bytes,
    });
  const counters = async () => ({
    reservations: (
      await database`select count(*)::int n from app.ai_audio_reservations`
    )[0].n,
    settlements: (
      await database`select count(*)::int n from app.ai_audio_settlements`
    )[0].n,
    unknowns: (
      await database`select count(*)::int n from app.ai_audio_unknowns`
    )[0].n,
  });
  const domain = async () =>
    (
      await database.unsafe(
        `select jsonb_object_agg(name,hash) value from(select schemaname||'.'||tablename name,(xpath('/table/row/hash/text()',query_to_xml(format('select md5(coalesce(jsonb_agg(to_jsonb(x)order by to_jsonb(x)::text)::text,''[]''))hash from %I.%I x',schemaname,tablename),false,false,'')))[1]::text hash from pg_tables where schemaname='app' and tablename not like 'ai_%')s`,
      )
    )[0].value;
  const before = await counters(),
    beforeDomain = await domain();
  assert.equal((await post(athlete)).status(), 403);
  assert.equal(
    (await post(coach, randomUUID(), wav, "https://foreign.test")).status(),
    400,
  );
  assert.equal(
    (await post(coach, randomUUID(), Buffer.alloc(50))).status(),
    400,
  );
  assert.deepEqual(await counters(), before);
  const transcribe = async (text) => {
    await control({ audioMode: "ready", audioText: text });
    const r = await post();
    assert.equal(r.status(), 200, await r.text());
    const body = await r.json();
    assert.equal(body.scope, scope);
    assert.equal(body.text, text);
    return body.text;
  };
  const id = randomUUID();
  await control({ audioMode: "ready", audioText: "Show my working hours" });
  assert.equal((await post(coach, id)).status(), 200);
  assert.equal(
    (await post(coach, id)).status(),
    409,
    "Exact replay must never resend",
  );
  assert.deepEqual(await counters(), {
    ...before,
    reservations: before.reservations + 1,
    settlements: before.settlements + 1,
  });
  assert.deepEqual(
    await domain(),
    beforeDomain,
    "Transcription may not mutate any domain table",
  );
  await control({ audioMode: "unknown" });
  assert.equal((await post()).status(), 200);
  await control({ audioMode: "unavailable" });
  assert.equal((await post()).status(), 503);
  const unknown = await counters();
  assert.equal(unknown.unknowns, before.unknowns + 2);
  assert.equal(unknown.settlements, before.settlements + 1);
  await control({
    audioMode: "ready",
    audioText: "Show my working hours",
    tool: { name: "list_session_types", args: { offset: 0 } },
  });
  pass(
    "real audio Auth/origin/WAV admission, canonical duration settlement, exact replay/no resend, missing/failing usage holds and zero domain writes from transcription",
  );

  await instrumentVoicePage(coach.page);
  await coach.context.grantPermissions(["microphone"], { origin: base });
  await coach.page.goto(base + "/coach", { waitUntil: "networkidle" });
  const browserReady = await coach.page.evaluate(async (expectedScope) => {
    const [session, actor, assistant] = await Promise.all(
      ["/api/auth/session", "/api/auth/actor", "/api/assistant"].map(
        async (url) => (await fetch(url, { cache: "no-store" })).json(),
      ),
    );
    return {
      session: session.status,
      actor: actor.status,
      coach: actor.coachAccessStatus,
      assistant: assistant.state,
      scoped: assistant.scope === expectedScope,
    };
  }, scope);
  await writeFile(
    path.join(output, "voice-browser-readiness.json"),
    JSON.stringify(browserReady, null, 2),
  );
  assert.deepEqual(browserReady, {
    session: "signed-in",
    actor: "authorized",
    coach: "approved",
    assistant: "ready",
    scoped: true,
  });
  // Use the ordinary focus revalidation after independent eligibility setup.
  await coach.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await coach.page.locator(".assistant-entry:visible").click();
  const dialog = coach.page.getByRole("dialog", { name: "Coach assistant" });
  const composer = dialog.getByRole("textbox", {
    name: "Message your assistant",
  });
  await dialog
    .getByRole("button", { name: "More options", exact: true })
    .click();
  const startConversation = dialog.getByRole("button", {
    name: "Start conversation",
    exact: true,
  });
  await expect(startConversation).toHaveAccessibleDescription(
    /OpenAI.*shared AI budget/,
  );
  await startConversation.click();
  await expect(
    dialog.getByRole("meter", { name: "Microphone input level", exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await expect(
    dialog.getByText("Current information", { exact: true }).first(),
  ).toBeVisible({ timeout: 30000 });
  await expect(
    dialog.getByRole("button", { name: "Stop reply", exact: true }),
  ).toHaveCount(0);
  await expect(composer).toHaveValue("");
  assert.deepEqual(
    await domain(),
    beforeDomain,
    "Automatic read-only voice turn must not change domain records",
  );
  await dialog
    .getByRole("button", { name: "End conversation", exact: true })
    .click();
  const [beforeManual] =
    await database`select count(*)::int n from app.ai_budget_reservations`;
  await dialog
    .getByRole("button", { name: "Record a voice message", exact: true })
    .click();
  await expect(
    dialog.getByRole("meter", { name: "Microphone input level", exact: true }),
  ).toBeVisible();
  await coach.page.waitForTimeout(1200);
  await dialog
    .getByRole("button", { name: "Stop recording and edit", exact: true })
    .click();
  await expect(composer).not.toHaveValue("", { timeout: 20000 });
  const [afterStop] =
    await database`select count(*)::int n from app.ai_budget_reservations`;
  assert.equal(
    afterStop.n,
    beforeManual.n,
    "Stop must not admit a chat request",
  );
  assert.deepEqual(await domain(), beforeDomain);
  await composer.fill("Show my working hours");
  await composer.press("Enter");
  await expect(
    dialog.getByRole("button", { name: "Stop reply", exact: true }),
  ).toHaveCount(0, { timeout: 20000 });
  await expect(composer).toHaveValue("");
  assert.deepEqual(await domain(), beforeDomain);
  pass(
    "manual mic Stop→actual codec/ASR/settlement→editable draft admits zero chat attempts; explicit edited Send performs one read only",
  );
  await composer.fill("Show my session types");
  await composer.press("Enter");
  await expect(
    dialog.getByText("Current information", { exact: true }).last(),
  ).toBeVisible({ timeout: 20000 });
  await expect(
    dialog.getByRole("button", { name: "Stop reply", exact: true }),
  ).toHaveCount(0);
  await expect(composer).toHaveValue("");
  assert.equal(
    await coach.page.evaluate(() =>
      window.__voiceStreams.every((s) =>
        s.getTracks().every((t) => t.readyState === "ended"),
      ),
    ),
    true,
  );
  await coach.page.keyboard.press("Escape");
  pass(
    "actual synthetic microphone→pause→codec→authenticated audio API→SQL charge→automatic voice-channel read→End→typed read; domain records unchanged",
  );
  return { transcribe, counters };
}
