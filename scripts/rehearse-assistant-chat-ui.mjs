// MOV-304: production components with explicit UI/API fixtures; no SQL/Auth/provider proof.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { randomUUID } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import {
  createVoiceFixture,
  instrumentVoicePage,
  rehearseAssistantVoiceUI,
} from "./lib/assistant-voice-ui.mjs";
const voiceMode = process.argv.includes("--voice");
assert.ok(
  process.argv.slice(2).every((arg) => arg === "--voice"),
  "Only --voice is accepted",
);
const root = process.cwd(),
  base = "http://127.0.0.1:3214",
  marker = randomUUID(),
  fixtureExpiry = Math.floor(Date.now() / 1000) + 3600;
const scratch = await mkdtemp(path.join(tmpdir(), "mov304-chat-ui-"));
const output = path.join(
  root,
  voiceMode
    ? "test-results/assistant-voice-ui"
    : "test-results/assistant-chat-ui",
  marker,
);
let server,
  browser,
  log = "";
const errors = [],
  checks = [];
const pass = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
try {
  await mkdir(output, { recursive: true });
  await writeFile(
    path.join(output, "recovery.json"),
    JSON.stringify({ scratch, base, marker }, null, 2),
  );
  for (const host of ["127.0.0.1", "::1"])
    await new Promise((resolve, reject) => {
      const s = net.createServer();
      s.once("error", reject);
      s.listen(3214, host, () => s.close(resolve));
    });
  for (const name of [
    "src",
    "package.json",
    "tsconfig.json",
    "postcss.config.mjs",
  ])
    await cp(path.join(root, name), path.join(scratch, name), {
      recursive: true,
    });
  if (voiceMode) {
    execFileSync(process.execPath, ["scripts/prepare-voice-detector.mjs"], {
      cwd: root,
      stdio: "pipe",
    });
    await cp(
      path.join(root, "public/vendor/voice-vad"),
      path.join(scratch, "public/vendor/voice-vad"),
      { recursive: true },
    );
  }
  await symlink(
    path.join(root, "node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  await mkdir(path.join(scratch, "tests/fixtures"), { recursive: true });
  await writeFile(
    path.join(scratch, "tests/fixtures/assistant-chat-ui.tsx"),
    (
      await readFile(
        path.join(root, "tests/fixtures/assistant-chat-ui.tsx"),
        "utf8",
      )
    ).replace("expiresAt: null,", `expiresAt: ${fixtureExpiry},`),
  );
  const styles = (await readFile(path.join(root, "src/app/layout.tsx"), "utf8"))
    .split("\n")
    .filter((line) => /^import ".*(?:\.css|@fontsource[^\"]*)";$/.test(line));
  await writeFile(
    path.join(scratch, "src/app/layout.tsx"),
    `${styles.join("\n")}\nimport Fixture from "../../tests/fixtures/assistant-chat-ui";export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body><Fixture>{children}</Fixture></body></html>}`,
  );
  const page = `import Link from "next/link";export default function Page(){return <div style={{minHeight:1200,padding:24}}><h1>Owned assistant fixture</h1><p>Fictional coach setup. No real data is loaded.</p><Link href="/coach/session-types">Session types fixture</Link><br/><Link href="/profile/coach">Coach profile fixture</Link><br/><Link href="/account">Account fixture</Link><br/><Link href="/sessions/calendar">Athlete view fixture</Link></div>}`;
  for (const route of [
    "",
    "messages",
    "sign-in",
    "coach",
    "coach/session-types",
    "profile/coach",
    "account",
    "sessions/calendar",
  ]) {
    await mkdir(path.join(scratch, "src/app", route), { recursive: true });
    await writeFile(path.join(scratch, "src/app", route, "page.tsx"), page);
  }
  await mkdir(path.join(scratch, "src/app/assistant-ui-identity"), {
    recursive: true,
  });
  await writeFile(
    path.join(scratch, "src/app/assistant-ui-identity/route.ts"),
    `export function GET(){return Response.json({marker:${JSON.stringify(marker)}})}`,
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/SUPABASE|DATABASE|MOVX|AUTH|NEXT_PUBLIC|RESEND|NOTIFICATION|CRON|SMTP|MUX|COACH_REVIEW|OPENAI|PREMIUM|API_KEY|TOKEN|SECRET|PASSWORD/.test(
          key,
        ),
    ),
  );
  server = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/next/dist/bin/next"),
      "dev",
      "--webpack",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3214",
    ],
    {
      cwd: scratch,
      env: { ...env, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  server.stdout.on("data", (c) => (log += c));
  server.stderr.on("data", (c) => (log += c));
  const deadline = Date.now() + 60000;
  while (
    !log.includes("Ready") &&
    Date.now() < deadline &&
    server.exitCode === null
  )
    await new Promise((r) => setTimeout(r, 200));
  assert.ok(log.includes("Ready"), "Owned server not ready");
  assert.equal(
    (await (await fetch(base + "/assistant-ui-identity")).json()).marker,
    marker,
  );
  const fakeAudio = voiceMode ? await createVoiceFixture(output) : null;
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: voiceMode
      ? [
          "--use-fake-device-for-media-stream",
          "--use-fake-ui-for-media-stream",
          `--use-file-for-fake-audio-capture=${fakeAudio}`,
        ]
      : [],
  });
  const browserContext = await browser.newContext();
  const pageObject = await browserContext.newPage();
  if (voiceMode) {
    await pageObject
      .context()
      .grantPermissions(["microphone"], { origin: base });
    await instrumentVoicePage(pageObject);
  }
  pageObject.on("pageerror", (e) => errors.push(e.message));
  const actor = {
    status: "authorized",
    profile: {
      slug: "fixture-coach",
      displayName: "Fixture Coach",
      avatarUrl: null,
      coachPortraitUrl: null,
    },
    demoRun: { slug: "mov304", name: "Isolated assistant interface" },
    role: "member",
    coachAccessStatus: "approved",
  };
  let mode = "ready",
    configuredCapabilities = false,
    sessionStatus = "signed-in",
    posts = 0,
    expiry = fixtureExpiry,
    loginContext = "d".repeat(64),
    actorDelay = 0,
    readinessDelay = 0,
    readinessReads = 0,
    commandReads = 0,
    commandReadDelay = 0,
    commandReadFailure = false,
    subject = "30400000-0000-4000-8000-000000000001",
    scope = "a".repeat(64),
    pendingRecord = null;
  const athleteScope = "e".repeat(64);
  let voicePosts = 0,
    voiceAvailable = voiceMode,
    voiceStatusDelay = 0,
    voiceStatusReads = 0,
    voiceReplyMode = "ready",
    voiceReplyText = "Show my working hours",
    speechMode = "unavailable",
    speechPosts = 0,
    speechReads = 0;
  const speechTexts = [];
  const voiceAudio = [],
    inputs = [];
  const receipts = new Map();
  await pageObject.context().route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/actor") {
      if (actorDelay) await new Promise((r) => setTimeout(r, actorDelay));
      return route.fulfill({ json: actor });
    }
    if (url.pathname === "/api/auth/session")
      return route.fulfill({
        json:
          sessionStatus === "signed-in"
            ? {
                status: "signed-in",
                subject,
                email: "fixture@example.invalid",
                expiresAt: expiry,
                loginContext,
              }
            : { status: "signed-out" },
      });
    if (url.pathname === "/api/assistant/commands") {
      if (route.request().method() === "GET") {
        commandReads++;
        if (commandReadDelay)
          await new Promise((resolve) => setTimeout(resolve, commandReadDelay));
        if (commandReadFailure)
          return route.fulfill({ status: 503, json: { state: "unavailable" } });
        if (readinessDelay)
          await new Promise((resolve) => setTimeout(resolve, readinessDelay));
        return route.fulfill({
          json: { state: "ready", scope, pending: pendingRecord },
        });
      }
      const { action, operationId } = route.request().postDataJSON();
      let result = receipts.get(operationId) ?? {
        state: "unknown",
        operationId,
        data: { message: "Pending fixture change." },
      };
      if (action === "ack") {
        pendingRecord = null;
        return route.fulfill({ json: result });
      }
      if (action === "apply") {
        result = {
          state: "committed",
          operationId,
          target: "fixture",
          revision: 1,
          data: {
            message: "Fixture session type saved.",
            href: "/coach/session-types",
          },
        };
        receipts.set(operationId, result);
        pendingRecord = result;
      }
      if (action === "discard" && result.state !== "committed") {
        result = { state: "rejected", operationId };
        receipts.set(operationId, result);
        pendingRecord = null;
      }
      return route.fulfill({ json: result });
    }
    if (url.pathname === "/api/assistant/speech") {
      if (route.request().method() === "GET") {
        speechReads++;
        return route.fulfill({
          json: {
            state: speechMode === "unavailable" ? "unavailable" : "ready",
            scope,
          },
        });
      }
      speechPosts++;
      speechTexts.push(route.request().postDataJSON().text);
      const selected = speechMode;
      if (selected === "slow")
        await new Promise((resolve) => setTimeout(resolve, 41000));
      if (selected === "delayed")
        await new Promise((resolve) => setTimeout(resolve, 900));
      if (selected === "transcript-failure")
        return route.fulfill({
          status: 503,
          json: {
            state: "unavailable",
            stage: "settlement",
            rejection: "transcript",
          },
        });
      if (selected === "budget")
        return route.fulfill({ status: 429, json: { state: "budget" } });
      if (selected === "failure")
        return route.fulfill({ status: 503, json: { state: "unavailable" } });
      const wav = Buffer.alloc(44 + 24000 * 2 * 5);
      wav.write("RIFF");
      wav.writeUInt32LE(wav.length - 8, 4);
      wav.write("WAVEfmt ", 8);
      wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20);
      wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(24000, 24);
      wav.writeUInt32LE(48000, 28);
      wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34);
      wav.write("data", 36);
      wav.writeUInt32LE(wav.length - 44, 40);
      return route.fulfill({
        body: wav,
        headers: {
          "content-type": "audio/wav",
          "x-assistant-scope": scope,
          "x-assistant-request": route.request().headers()[
            "x-assistant-request"
          ],
        },
      });
    }
    if (url.pathname === "/api/assistant/voice") {
      if (route.request().method() === "GET") {
        voiceStatusReads++;
        const available = voiceAvailable,
          statusScope = scope;
        if (voiceStatusDelay)
          await new Promise((resolve) => setTimeout(resolve, voiceStatusDelay));
        return route.fulfill({
          json: {
            state: available ? "ready" : "unavailable",
            scope: statusScope,
          },
        });
      }
      voicePosts++;
      const bytes = route.request().postDataBuffer();
      assert.ok(bytes && bytes.length > 44 && bytes.length <= 960044);
      assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
      voiceAudio.push({
        rate: bytes.readUInt32LE(24),
        channels: bytes.readUInt16LE(22),
        bits: bytes.readUInt16LE(34),
        duration: (bytes.length - 44) / 32000,
      });
      const kind = voiceReplyMode;
      if (kind === "denied")
        return route.fulfill({ status: 403, json: { state: "denied" } });
      if (kind === "unknown")
        return route.fulfill({ status: 409, json: { state: "unknown" } });
      if (kind === "delayed")
        await new Promise((resolve) => setTimeout(resolve, 900));
      return route.fulfill({
        json: {
          state: "ready",
          scope,
          requestId: route.request().headers()["x-assistant-request"],
          text: voiceReplyText,
        },
      });
    }
    if (url.pathname !== "/api/assistant")
      return route.fulfill({
        json: { status: "unavailable", count: 0, items: [] },
      });
    if (route.request().method() === "GET") {
      readinessReads++;
      if (readinessDelay)
        await new Promise((resolve) => setTimeout(resolve, readinessDelay));
      const recover = url.searchParams.get("recover") === "1";
      const athlete = url.searchParams.get("workspace") === "athlete";
      // Count logical journal reads whether combined or explicitly requested.
      if (
        recover &&
        !athlete &&
        ![
          "hidden",
          "nonpremium",
          "pilot",
          "coachblocked",
          "unverified",
        ].includes(mode)
      ) {
        commandReads++;
        if (commandReadDelay)
          await new Promise((resolve) => setTimeout(resolve, commandReadDelay));
        if (commandReadFailure)
          return route.fulfill({
            json: { state: "unavailable", recovery: "unavailable" },
          });
      }
      return route.fulfill({
        json:
          mode === "hidden"
            ? { state: "denied" }
            : mode === "nonpremium"
              ? { state: "premium-required" }
              : mode === "pilot"
                ? { state: "pilot-required" }
                : mode === "coachblocked"
                  ? { state: "coach-required" }
                  : mode === "unverified"
                    ? { state: "unavailable" }
                    : {
                        state:
                          mode === "limit"
                            ? "exhausted"
                            : mode === "unavailable"
                              ? "unavailable"
                              : "ready",
                        scope: athlete ? athleteScope : scope,
                        ...(configuredCapabilities
                          ? {
                              capabilities: {
                                voiceInput: voiceAvailable,
                                cloudSpeech: speechMode !== "unavailable",
                              },
                            }
                          : {}),
                        ...(recover
                          ? { pending: athlete ? null : pendingRecord }
                          : {}),
                        ...(mode === "limit"
                          ? { resetsAt: "2026-12-01T00:00:00+01:00" }
                          : {}),
                      },
      });
    }
    posts++;
    const input = route.request().postDataJSON();
    inputs.push(input);
    if (mode === "failure") return route.abort("failed");
    if (mode === "delayed") await new Promise((r) => setTimeout(r, 800));
    const events = [
      { type: "start" },
      {
        type: "text",
        text:
          input.view === "athlete"
            ? "Open Events to find a group session."
            : mode === "delayed"
              ? "Late private reply"
              : mode === "spoken-hours"
                ? "Tuesday: 17:00–19:00 at Studio."
                : "Your coach setup is ready for review.",
      },
      ...(["clarification", "review"].includes(mode)
        ? [
            {
              type: "tool",
              result: {
                state: "needs-input",
                ...(mode === "review" ? { operationId: randomUUID() } : {}),
                data: {
                  message:
                    mode === "review"
                      ? "Replace Tuesday hours with14:00–18:00 at Fictional pilot location."
                      : "Which training location should I use?",
                  ...(mode === "review" ? { applyMode: "review" } : {}),
                  href: "/coach",
                },
              },
            },
          ]
        : []),
      ...(mode === "spoken-hours"
        ? [
            {
              type: "tool",
              result: {
                state: "ready",
                data: {
                  message: "Current recurring weekly hours.",
                  timezone: "Europe/Berlin",
                  href: "/coach",
                  items: [
                    {
                      weekday: "Tuesday",
                      hours: [{ location: "Studio", hours: ["17:00–19:00"] }],
                    },
                  ],
                },
              },
            },
          ]
        : []),
      ...(mode === "commit"
        ? [
            {
              type: "tool",
              result: {
                state: "committed",
                operationId: "30400000-0000-4000-8000-000000000002",
                target: "fixture",
                revision: 1,
                data: {
                  message: "Fixture session type saved.",
                  summary:
                    "Create private session type Fixture Strength, 75 minutes.",
                  href: "/coach/session-types",
                },
              },
            },
          ]
        : []),
      { type: "done" },
    ];
    for (const event of events)
      if (event.type === "tool" && event.result.operationId) {
        receipts.set(event.result.operationId, event.result);
        pendingRecord = event.result;
      }
    return route.fulfill({
      contentType: "application/x-ndjson",
      body:
        events
          .map((e) =>
            JSON.stringify({ scope: input.scope, turnId: input.turnId, ...e }),
          )
          .join("\n") + "\n",
    });
  });
  const entry = () => pageObject.locator(".assistant-entry:visible"),
    brandedDialog = () =>
      pageObject.getByRole("dialog", { name: "MovX AI", exact: true }),
    accessDialog = () =>
      brandedDialog().filter({ has: pageObject.locator(".assistant-access") }),
    dialog = () =>
      brandedDialog().filter({
        has: pageObject.getByText("Community view", { exact: true }),
      }),
    athleteDialog = () =>
      brandedDialog().filter({
        has: pageObject.getByText("Personal view", { exact: true }),
      }),
    composer = () =>
      pageObject.getByRole("textbox", { name: "Message MovX AI" });
  actor.coachAccessStatus = "not-applied";
  for (const width of [1440, 375, 320]) {
    await pageObject.setViewportSize({ width, height: 852 });
    await pageObject.goto(base + "/sessions/calendar", {
      waitUntil: "domcontentloaded",
      timeout: 90000,
    });
    await expect(pageObject.locator("html")).toHaveAttribute(
      "data-assistant-fixture-hydrated",
      "true",
      { timeout: 30000 },
    );
    await expect(entry()).toBeVisible();
    await expect(entry()).toHaveAccessibleName("MovX AI");
    await entry().focus();
    await pageObject.keyboard.press("Enter");
    await expect(
      athleteDialog().getByRole("heading", { name: "How can I help?" }),
    ).toBeVisible();
    await expect(athleteDialog()).not.toContainText("External athletes");
    await composer().fill("How do I find a group session?");
    await composer().press("Enter");
    await expect(athleteDialog()).toContainText(
      "Open Events to find a group session.",
    );
    assert.equal(inputs.at(-1)?.view, "athlete");
    assert.equal(inputs.at(-1)?.scope, athleteScope);
    await pageObject.keyboard.press("Escape");
    await expect(entry()).toBeFocused();
    pass(
      `${width}px customer chat uses its own scope and discovery guidance with keyboard access`,
    );
  }
  actor.coachAccessStatus = "approved";
  if (voiceMode)
    await rehearseAssistantVoiceUI({
      page: pageObject,
      base,
      entry,
      dialog,
      composer,
      output,
      pass,
      fixture: {
        speech: (value) => {
          speechMode = value;
        },
        speechPosts: () => speechPosts,
        speechTexts: () => speechTexts,
        speechReads: () => speechReads,
        mode: (value) => {
          mode = value;
        },
        available: (value) => {
          voiceAvailable = value;
        },
        approval: (value) => {
          actor.coachAccessStatus = value;
        },
        statusDelay: (value) => {
          voiceStatusDelay = value;
        },
        statusReads: () => voiceStatusReads,
        voiceText: (value) => {
          voiceReplyText = value;
        },
        voiceMode: (value) => {
          voiceReplyMode = value;
        },
        posts: () => posts,
        voicePosts: () => voicePosts,
        inputs: () => inputs,
        audio: () => voiceAudio,
      },
    });
  for (const width of [1440, 375, 320]) {
    await pageObject.setViewportSize({ width, height: 852 });
    readinessDelay = 5500;
    const before = posts;
    const readsBefore = readinessReads;
    await pageObject.goto(base + "/coach", {
      waitUntil: "domcontentloaded",
      timeout: 90000,
    });
    await expect(entry()).toHaveCount(1, { timeout: 20000 });
    // Closed assistants no longer fetch eligibility merely because a page loads.
    await pageObject.waitForFunction(
      () =>
        document.documentElement.dataset.assistantFixtureHydrated === "true",
    );
    assert.equal(readinessReads, readsBefore);
    await entry().focus();
    await pageObject.keyboard.press("Enter");
    await expect.poll(() => readinessReads).toBeGreaterThan(readsBefore);
    await expect(
      accessDialog().getByText("Checking MovX AI access…", { exact: true }),
    ).toBeVisible();
    await expect(accessDialog()).not.toContainText(
      "The assistant requires Premium access",
    );
    await expect(dialog()).toBeVisible({ timeout: 20000 });
    await expect(
      dialog().getByRole("heading", { name: "What would you like to set up?" }),
    ).toBeInViewport({ ratio: 1 });
    const guide = dialog().getByRole("list", {
      name: "Available coach setup actions",
    });
    await expect(guide.getByRole("listitem")).toHaveCount(5);
    for (const action of [
      "View, add or replace weekly hours",
      "View or add days off",
      "create, edit, archive or restore",
      "look up or change addresses",
      "send, resend or revoke their invitations",
    ])
      await expect(guide).toContainText(action);
    await pageObject.screenshot({
      path: path.join(output, `available-actions-${width}.png`),
    });
    if (width === 320) {
      await pageObject.setViewportSize({ width, height: 420 });
      await dialog()
        .getByRole("button", { name: "Show my working hours", exact: true })
        .click();
      await expect(composer()).toHaveValue("Show my working hours");
      await expect(composer()).toBeInViewport({ ratio: 1 });
      await expect(
        dialog().getByRole("button", { name: "Send message", exact: true }),
      ).toBeInViewport({ ratio: 1 });
      assert.equal(posts, before, "Short-screen example never auto-sends");
      await pageObject.screenshot({
        path: path.join(output, "available-actions-short-320.png"),
      });
      await pageObject.setViewportSize({ width, height: 852 });
      pass("320×420 welcome scrolls to examples without hiding the composer");
    }
    await dialog()
      .getByRole("button", { name: "Add working hours", exact: true })
      .focus();
    await pageObject.keyboard.press("Enter");
    await expect(composer()).toHaveValue("Help me add working hours.");
    await expect(composer()).toBeFocused();
    assert.equal(posts, before, "An add-hours example never submits a command");
    await composer().fill("Help me add hours on Tuesday.");
    await expect(composer()).toHaveValue("Help me add hours on Tuesday.");
    await dialog()
      .getByRole("button", { name: "Create a session type", exact: true })
      .click();
    await expect(composer()).toHaveValue("Help me create a session type.");
    await expect(composer()).toBeFocused();
    await dialog()
      .getByRole("button", { name: "Show all I can do", exact: true })
      .click();
    await expect(composer()).toHaveValue(
      "What can you help me view, add or change?",
    );
    assert.equal(posts, before, "Capability examples remain editable drafts");
    pass(
      `${width}px current read/write actions and draft-only keyboard examples`,
    );
    await composer().fill("Show my hours");
    await expect(
      dialog().getByRole("button", { name: "Send message", exact: true }),
    ).toBeEnabled({ timeout: 20000 });
    assert.equal(posts, before, "Startup and opening never submit a message");
    await pageObject.keyboard.press("Escape");
    await expect(entry()).toBeFocused();
    readinessDelay = 0;
    pass(
      `${width}px slow authenticated readiness, keyboard entry and no auto-send`,
    );
  }
  for (const width of [1440, 375, 320]) {
    await pageObject.setViewportSize({ width, height: 852 });
    mode = "ready";
    await pageObject.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    await expect(entry()).toHaveCount(1);
    await entry().click();
    await expect(dialog()).toBeVisible();
    await composer().fill("Show my working hours after recovery");
    const before = posts,
      reads = commandReads;
    commandReadDelay = 15500;
    await dialog()
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await expect.poll(() => commandReads).toBeGreaterThan(reads);
    assert.equal(posts, before, "Do not infer until recovery is verified");
    await expect(composer()).toHaveValue(
      "Show my working hours after recovery",
    );
    await expect.poll(() => posts, { timeout: 25000 }).toBe(before + 1);
    await expect(dialog()).toContainText("Reply ready");
    await expect(composer()).toHaveValue("");
    commandReadDelay = 0;
    commandReadFailure = true;
    await composer().fill("Keep this draft on recovery failure");
    await dialog()
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await expect(dialog()).toContainText(
      "Pending changes could not be checked",
    );
    assert.equal(posts, before + 1);
    await expect(composer()).toHaveValue("Keep this draft on recovery failure");
    await expect(dialog()).not.toContainText(
      "The assistant is unavailable. Your message is still here.",
    );
    commandReadFailure = false;
    await pageObject.screenshot({
      path: path.join(output, `pending-recovery-failure-${width}.png`),
    });
    await pageObject.keyboard.press("Escape");
    pass(
      `${width}px slow pending recovery beyond15s sends once after verification; failed read keeps specific error/draft and sends no inference`,
    );
  }
  for (const width of [1440, 375, 320]) {
    await pageObject.setViewportSize({ width, height: 852 });
    for (const denied of [
      "nonpremium",
      "unverified",
      "hidden",
      "pilot",
      "coachblocked",
    ]) {
      mode = denied;
      const before = posts;
      await pageObject.goto(base + "/coach", { waitUntil: "networkidle" });
      await expect(entry()).toHaveCount(1);
      await entry().focus();
      await pageObject.keyboard.press("Enter");
      await expect(accessDialog()).toBeVisible();
      await expect(
        accessDialog().getByRole("heading", {
          name: "MovX AI temporarily unavailable",
          exact: true,
        }),
      ).toBeVisible();
      await expect(accessDialog()).not.toContainText("Premium");
      await expect(composer()).toHaveCount(0);
      await expect(
        pageObject.getByRole("button", {
          name: "Start conversation",
          exact: true,
        }),
      ).toHaveCount(0);
      const bounds = await accessDialog().boundingBox();
      assert.ok(
        bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
      );
      await expect(
        accessDialog().getByRole("button", {
          name: "Check access",
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(accessDialog()).not.toContainText("check again");
      assert.equal(posts, before);
      await pageObject.screenshot({
        path: path.join(output, `assistant-access-${denied}-${width}.png`),
      });
      if (["nonpremium", "pilot", "coachblocked"].includes(denied)) {
        const reads = readinessReads;
        await pageObject.keyboard.press("Escape");
        await entry().click();
        await expect(accessDialog()).toBeVisible();
        await expect(accessDialog()).not.toContainText(
          "Checking MovX AI access",
        );
        assert.equal(
          readinessReads,
          reads,
          "Known guidance is reused on reopen",
        );
      }
      if (denied === "nonpremium") {
        mode = "ready";
        await pageObject.evaluate(() =>
          window.dispatchEvent(new Event("focus")),
        );
        await expect(dialog()).toBeVisible();
        await expect(composer()).toHaveValue("");
        assert.equal(posts, before, "Access recovery never submits a message");
      }
      await pageObject.keyboard.press("Escape");
      await expect(entry()).toBeFocused();
    }
    sessionStatus = "signed-out";
    await pageObject.evaluate(() =>
      window.dispatchEvent(new Event("movx-auth-session")),
    );
    await expect(
      pageObject.getByRole("button", {
        name: "Account menu for Fixture Coach",
      }),
    ).toHaveCount(0);
    await entry().click();
    await expect(
      accessDialog().getByRole("link", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect(composer()).toHaveCount(0);
    await pageObject.keyboard.press("Escape");
    for (const route of ["/", "/account", "/messages", "/sign-in"]) {
      await pageObject.goto(base + route, { waitUntil: "networkidle" });
      // The initial server fixture intentionally starts signed in. Wait for
      // all parent subscriptions before simulating external sign-out.
      await expect(pageObject.locator("html")).toHaveAttribute(
        "data-assistant-fixture-hydrated",
        "true",
        { timeout: 20000 },
      );
      await pageObject.evaluate(() =>
        window.dispatchEvent(new Event("movx-auth-session")),
      );
      await expect(
        pageObject.getByRole("button", {
          name: "Account menu for Fixture Coach",
        }),
      ).toHaveCount(0);
      if (width <= 767 && (route === "/" || route === "/sign-in"))
        await pageObject.locator(".public-mobile-menu > summary").click();
      await expect(entry()).toHaveCount(1);
      await entry().click();
      await expect(
        accessDialog().getByRole("link", { name: "Sign in", exact: true }),
      ).toBeVisible();
      await expect(composer()).toHaveCount(0);
      await pageObject.keyboard.press("Escape");
      await expect(entry()).toBeFocused();
    }
    sessionStatus = "signed-in";
    mode = "ready";
    pass(
      `${width}px access recovery, guest sign-in and no private controls before verification`,
    );
  }
  mode = "ready";
  // MOV-335: a complete review is distinct from a missing-detail question.
  for (const width of [1440, 375, 320]) {
    await pageObject.setViewportSize({ width, height: 852 });
    mode = "clarification";
    await pageObject.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    await entry().focus();
    await pageObject.keyboard.press("Enter");
    await composer().fill("Change Tuesday hours.");
    await pageObject.keyboard.press("Enter");
    await expect(
      dialog().getByText("More detail needed", { exact: true }),
    ).toBeVisible();
    await expect(
      dialog().getByText("Review this change", { exact: true }),
    ).toHaveCount(0);
    await pageObject.keyboard.press("Escape");
    await expect(entry()).toBeFocused();
    mode = "review";
    await pageObject.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    await entry().focus();
    await pageObject.keyboard.press("Enter");
    await composer().fill("Use Fictional pilot location for that change.");
    await pageObject.keyboard.press("Enter");
    await expect(
      dialog().getByText("Review this change", { exact: true }),
    ).toBeVisible();
    await expect(
      dialog().getByText("More detail needed", { exact: true }),
    ).toHaveCount(0);
    assert.equal(pendingRecord?.state, "needs-input");
    await pageObject.screenshot({
      path: path.join(output, `review-title-${width}.png`),
    });
    await dialog()
      .getByRole("button", { name: "Discard pending change" })
      .focus();
    await pageObject.keyboard.press("Enter");
    await expect.poll(() => pendingRecord).toBeNull();
    await pageObject.keyboard.press("Escape");
    await expect(entry()).toBeFocused();
    pass(
      `${width}px clarification versus review title, explicit discard and keyboard focus`,
    );
  }
  for (const width of [1440, 375, 320]) {
    mode = "unavailable";
    await pageObject.setViewportSize({ width, height: 852 });
    await pageObject.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    await expect(entry()).toHaveCount(1);
    const before = posts;
    await entry().focus();
    await pageObject.keyboard.press("Enter");
    await expect(dialog()).toBeVisible();
    await expect(dialog()).toContainText("temporarily unavailable");
    await composer().fill("Keep while paused");
    await expect(
      dialog().getByRole("button", { name: "Send message" }),
    ).toBeDisabled();
    await pageObject.keyboard.press("Enter");
    await dialog().getByRole("button", { name: "Check availability" }).click();
    await expect(dialog()).toContainText("temporarily unavailable");
    assert.equal(posts, before);
    const bounds = await dialog().boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await pageObject.screenshot({
      path: path.join(output, `unavailable-chat-${width}.png`),
    });
    const unavailableReads = readinessReads;
    await pageObject.keyboard.press("Escape");
    await entry().click();
    await expect(composer()).toHaveValue("Keep while paused");
    await expect(dialog()).toContainText("temporarily unavailable");
    assert.equal(
      readinessReads,
      unavailableReads,
      "Known eligibility is reused even with unavailable budget and legacy missing flags",
    );
    mode = "ready";
    await dialog().getByRole("button", { name: "Check availability" }).click();
    await expect(
      dialog().getByRole("button", { name: "Send message" }),
    ).toBeEnabled();
    await expect(composer()).toHaveValue("Keep while paused");
    assert.equal(posts, before);
    await pageObject.keyboard.press("Escape");
    await expect(entry()).toBeFocused();
    pass(
      `${width}px cold unavailable entry, keyboard panel, blocked send and read-only recovery`,
    );
  }
  for (const width of [1440, 375, 320]) {
    mode = "ready";
    await pageObject.setViewportSize({ width, height: 852 });
    await pageObject.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    await expect(entry()).toHaveCount(1);
    if (width === 1440) {
      const before = await entry().evaluate((b) =>
        b.nextElementSibling?.getAttribute("href"),
      );
      assert.equal(before, "/messages");
    } else {
      const box = await entry().boundingBox();
      assert.ok(box.y + box.height < 790);
    }
    await entry().focus();
    await pageObject.keyboard.press("Enter");
    await expect(dialog()).toBeVisible();
    await expect(composer()).toBeFocused();
    await composer().fill("Show my hours");
    await pageObject.keyboard.press("Enter");
    await expect(dialog()).toContainText(
      "Your coach setup is ready for review.",
    );
    await expect(
      pageObject.getByRole("button", { name: "Send message" }),
    ).toBeDisabled();
    await composer().fill("Keep my draft");
    await pageObject.keyboard.press("Escape");
    await expect(dialog()).toHaveCount(0);
    await expect(entry()).toBeFocused();
    await pageObject
      .getByRole("link", { name: "Session types fixture", exact: true })
      .click();
    await entry().click();
    await expect(composer()).toHaveValue("Keep my draft");
    await expect(dialog()).toContainText(
      "Your coach setup is ready for review.",
    );
    const bounds = await dialog().boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    const sendBox = await pageObject
      .getByRole("button", { name: "Send message" })
      .boundingBox();
    assert.ok(sendBox.y + sendBox.height <= 852);
    await pageObject.screenshot({
      path: path.join(output, `chat-${width}.png`),
      fullPage: false,
    });
    await pageObject.keyboard.press("Escape");
    await pageObject
      .getByRole("link", { name: "Coach profile fixture", exact: true })
      .click();
    await expect(entry()).toHaveCount(1);
    await entry().click();
    await expect(composer()).toHaveValue("Keep my draft");
    await pageObject.keyboard.press("Escape");
    await pageObject
      .getByRole("link", { name: "Account fixture", exact: true })
      .click();
    await expect(entry()).toHaveCount(1);
    await entry().click();
    await expect(composer()).toHaveValue("Keep my draft");
    await pageObject.reload({ waitUntil: "networkidle" });
    await entry().click();
    await expect(composer()).toHaveValue("");
    await expect(dialog()).not.toContainText(
      "Your coach setup is ready for review.",
    );
    await pageObject.keyboard.press("Escape");
    pass(
      `${width}px entry, keyboard, focus, responsive composer, navigation and reload lifetime`,
    );
  }
  await entry().click();
  await composer().fill("Keep across renewal");
  await pageObject.keyboard.press("Escape");
  expiry = Date.now() / 1000 + 3600;
  actorDelay = 500;
  await pageObject.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(entry()).toHaveCount(1);
  actorDelay = 0;
  await entry().click();
  await expect(composer()).toHaveValue("Keep across renewal", {
    timeout: 10000,
  });
  await pageObject.keyboard.press("Escape");
  pass(
    "same-subject session renewal hides unverified projection and retains tab memory",
  );
  mode = "commit";
  await entry().click();
  await composer().fill("Save fixture");
  await pageObject.keyboard.press("Enter");
  await expect(dialog().getByText("Saved", { exact: true })).toBeVisible();
  await expect(dialog()).toContainText(
    "Create private session type Fixture Strength, 75 minutes.",
  );
  mode = "limit";
  const paid = posts;
  await pageObject.keyboard.press("Escape");
  await pageObject.evaluate(() => window.dispatchEvent(new Event("focus")));
  await entry().click();
  await composer().fill("Check current allowance");
  await pageObject.keyboard.press("Enter");
  await expect(dialog()).toContainText("shared monthly AI allowance");
  await expect(dialog().getByText("Saved", { exact: true })).toBeVisible();
  assert.equal(posts, paid);
  pass(
    "monthly limit retains conversation and verified result without inference",
  );
  mode = "ready";
  await pageObject.getByRole("button", { name: "Check availability" }).click();
  mode = "failure";
  await composer().fill("Fail fixture");
  await expect(
    pageObject.getByRole("button", { name: "Send message" }),
  ).toBeEnabled();
  await pageObject.keyboard.press("Enter");
  await expect(dialog()).toContainText("reply was interrupted");
  await expect(dialog().getByText("Saved", { exact: true })).toBeVisible();
  pass("failed reply preserves verified commit");
  mode = "delayed";
  await composer().fill("Late fixture");
  await pageObject.keyboard.press("Enter");
  await pageObject.getByRole("button", { name: "Stop reply" }).click();
  await expect(dialog()).toContainText("does not undo");
  await pageObject.waitForTimeout(1000);
  await expect(dialog()).not.toContainText("Late private reply");
  pass("Stop fences late response");
  mode = "ready";
  await pageObject.setViewportSize({ width: 320, height: 420 });
  await expect(composer()).toBeVisible();
  await expect
    .poll(async () => {
      const keyboardButton = await pageObject
        .getByRole("button", { name: "Send message" })
        .boundingBox();
      return (
        !!keyboardButton && keyboardButton.y + keyboardButton.height <= 420
      );
    })
    .toBe(true);
  await expect(
    dialog().getByRole("button", {
      name: "Record a voice message",
      exact: true,
    }),
  ).toBeInViewport({ ratio: 1 });
  await pageObject.screenshot({
    path: path.join(output, "short-viewport-composer.png"),
  });
  await pageObject.setViewportSize({ width: 320, height: 852 });
  pass("reduced visual viewport keeps composer usable");
  mode = "hidden";
  // Session UI reuse is not entitlement polling. A fresh Send still denies
  // revoked access before inference and clears the prior private state.
  await composer().fill("Check current access");
  const beforeRevokedSend = posts;
  await pageObject.keyboard.press("Enter");
  await expect(dialog()).toHaveCount(0);
  assert.equal(posts, beforeRevokedSend);
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await expect(accessDialog()).toBeVisible();
  await expect(composer()).toHaveCount(0);
  await pageObject.keyboard.press("Escape");
  pass("server revocation keeps public entry and clears private conversation");
  mode = "ready";
  await pageObject.goto(base + "/coach");
  await entry().click();
  await composer().fill("Private draft");
  await pageObject.keyboard.press("Escape");
  const beforeAthleteReads = commandReads;
  await pageObject
    .getByRole("link", { name: "Athlete view fixture", exact: true })
    .click();
  await expect(pageObject).toHaveURL(base + "/sessions/calendar", {
    timeout: 20000,
  });
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await expect(
    athleteDialog().getByRole("heading", { name: "How can I help?" }),
  ).toBeVisible();
  assert.equal(
    commandReads,
    beforeAthleteReads,
    "Athlete view never discovers coach command receipts",
  );
  await expect(composer()).toHaveValue("");
  await expect(
    athleteDialog().getByRole("link", { name: "Find events" }),
  ).toHaveAttribute("href", "/events");
  await pageObject.keyboard.press("Escape");
  await pageObject.goto(base + "/coach");
  await entry().click();
  await expect(composer()).toHaveValue("");
  pass("athlete departure clears coach memory");
  await pageObject.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pagehide")),
  );
  await expect(dialog()).toHaveCount(0);
  await pageObject.evaluate(() =>
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    ),
  );
  await entry().click();
  await expect(composer()).toHaveValue("");
  pass("page lifecycle restoration clears private memory");
  await composer().fill("Private account draft");
  await pageObject.keyboard.press("Escape");
  subject = "30400000-0000-4000-8000-000000000009";
  scope = "b".repeat(64);
  actor.profile.slug = "another-fixture-coach";
  await pageObject.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await expect(composer()).toHaveValue("");
  pass("actual subject/profile change clears prior actor memory");
  configuredCapabilities = true;
  // Normal reload uses the same verified identity/expiry supplied in fixture
  // HTML. Earlier cases separately exercise token renewal and actor changes.
  subject = "30400000-0000-4000-8000-000000000001";
  actor.profile.slug = "fixture-coach";
  scope = "a".repeat(64);
  expiry = fixtureExpiry;
  mode = "ready";
  voiceAvailable = voiceMode;
  speechMode = "ready";
  const hintKey = "movx.assistant.eligibility.v3";
  await pageObject.context().addInitScript(() => {
    // Deliberately slow the async metadata binding so a cached open would
    // expose any transient Checking modal instead of passing by chance.
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      return digest(...args);
    };
    window.__assistantCheckingShown = 0;
    new MutationObserver((entries) => {
      for (const entry of entries)
        for (const node of entry.addedNodes) {
          if (!(node instanceof Element)) continue;
          const headings = node.matches("h3")
            ? [node]
            : [...node.querySelectorAll("h3")];
          for (const heading of headings)
            if (heading.textContent === "Checking MovX AI access…")
              window.__assistantCheckingShown++;
        }
    }).observe(document, { childList: true, subtree: true });
  });
  for (const width of [1440, 375, 320]) {
    await pageObject.setViewportSize({ width, height: 852 });
    await pageObject.evaluate((key) => localStorage.removeItem(key), hintKey);
    const before = readinessReads,
      voiceChecks = voiceStatusReads,
      speechChecks = speechReads;
    await pageObject.goto(base + "/coach", { waitUntil: "networkidle" });
    assert.equal(
      readinessReads,
      before,
      "Page load alone does not check assistant eligibility",
    );
    await entry().click();
    await expect(dialog()).toBeVisible();
    await expect
      .poll(() =>
        pageObject.evaluate((key) => !!localStorage.getItem(key), hintKey),
      )
      .toBe(true);
    await composer().fill("Private refresh draft");
    const afterOpen = readinessReads;
    await pageObject.reload({ waitUntil: "networkidle" });
    assert.equal(
      readinessReads,
      afterOpen,
      "A valid hint avoids another refresh-time eligibility read",
    );
    await entry().click();
    await expect(dialog()).toBeVisible({ timeout: 3000 });
    await expect(composer()).toHaveValue("");
    assert.equal(
      await pageObject.evaluate(() => window.__assistantCheckingShown),
      0,
      "Restoring a cache hit never paints the Checking screen, even with slow binding",
    );
    assert.equal(
      readinessReads,
      afterOpen,
      "Opening a fresh hinted UI needs no eligibility request",
    );
    assert.equal(
      voiceStatusReads,
      voiceChecks,
      "Configured voice needs no separate readiness GET",
    );
    assert.equal(
      speechReads,
      speechChecks,
      "Configured speech needs no separate readiness GET",
    );
    const saved = await pageObject.evaluate(
      (key) => localStorage.getItem(key),
      hintKey,
    );
    assert.doesNotMatch(
      saved,
      /Private refresh draft|messages|transcript|draft|pending/,
    );
    if (voiceMode) {
      const record = dialog().getByRole("button", {
        name: "Record a voice message",
        exact: true,
      });
      const uploads = voicePosts;
      assert.equal(await pageObject.evaluate(() => window.__voiceRequests), 0);
      await expect(record).toBeEnabled();
      await record.focus();
      await pageObject.keyboard.press("Enter");
      await expect(
        dialog().getByRole("button", {
          name: "Stop recording and edit",
          exact: true,
        }),
      ).toBeVisible({ timeout: 1500 });
      assert.equal(voiceStatusReads, voiceChecks);
      // Public local model initialization precedes mic acquisition. It is not
      // another eligibility/readiness request and has its own bounded fallback.
      await expect
        .poll(() => pageObject.evaluate(() => window.__voiceRequests), {
          timeout: 15000,
        })
        .toBe(1);
      await expect(
        dialog().getByRole("button", {
          name: "Stop recording and edit",
          exact: true,
        }),
      ).toBeVisible();
      assert.equal(
        voiceStatusReads,
        voiceChecks,
        "Record starts locally without an availability GET",
      );
      assert.equal(voicePosts, uploads, "Listening never uploads");
      await dialog()
        .getByRole("button", { name: "Cancel voice message", exact: true })
        .click();
    }
    await pageObject.keyboard.press("Escape");
    pass(
      `${width}px cached eligibility reload is empty, skips status reads and configured Record starts locally`,
    );
  }
  // A sibling tab shares eligibility only; each page owns its conversation.
  await entry().click();
  await composer().fill("Private original-tab draft");
  const beforeSibling = readinessReads;
  const sibling = await pageObject.context().newPage();
  sibling.on("pageerror", (error) => errors.push(error.message));
  await sibling.goto(base + "/coach", { waitUntil: "networkidle" });
  await sibling.locator(".assistant-entry:visible").click();
  const siblingDialog = sibling.getByRole("dialog", {
    name: "MovX AI",
  });
  await expect(siblingDialog).toBeVisible();
  await expect(
    sibling.getByRole("textbox", { name: "Message MovX AI" }),
  ).toHaveValue("");
  await expect(siblingDialog).not.toContainText("Private original-tab draft");
  assert.equal(
    readinessReads,
    beforeSibling,
    "A new same-login tab reuses eligibility without a GET",
  );
  assert.equal(
    await sibling.evaluate(() => window.__assistantCheckingShown),
    0,
  );
  mode = "nonpremium";
  const beforeSiblingDenial = posts;
  await pageObject.keyboard.press("Enter");
  await expect(dialog()).toHaveCount(0);
  await expect(siblingDialog).toHaveCount(0);
  assert.equal(posts, beforeSiblingDenial);
  await expect
    .poll(() => sibling.evaluate((key) => localStorage.getItem(key), hintKey))
    .toBe(null);
  await sibling.close();
  await pageObject.bringToFront();
  mode = "ready";
  await pageObject.goto(base + "/coach", { waitUntil: "networkidle" });
  await entry().click();
  await expect(dialog()).toBeVisible();
  await pageObject.keyboard.press("Escape");
  pass(
    "A new tab shares same-login eligibility without Checking, never shares a draft, and clears private UI on sibling denial",
  );
  if (voiceMode) {
    await entry().click();
    await expect(dialog()).toBeVisible();
    await dialog()
      .getByRole("button", { name: "Start conversation", exact: true })
      .click();
    await expect(
      dialog().getByRole("button", { name: "Mute microphone", exact: true }),
    ).toBeVisible();
    // Greeting playback keeps the mic off. Revoke input only after actual
    // capture begins, rather than assuming a fixed delay from Start.
    await expect(
      dialog().getByRole("meter", {
        name: "Microphone input level",
        exact: true,
      }),
    ).toBeVisible({ timeout: 20000 });
    await new Promise((resolve) => setTimeout(resolve, 2700));
    voiceReplyMode = "denied";
    mode = "unverified";
    readinessDelay = 800;
    await pageObject.evaluate(() =>
      window.__voiceStreams
        .at(-1)
        .getAudioTracks()
        .forEach((t) => {
          t.enabled = false;
        }),
    );
    await expect(dialog()).toHaveCount(0);
    await expect
      .poll(() =>
        pageObject.evaluate((key) => localStorage.getItem(key), hintKey),
      )
      .toBe(null);
    await pageObject.waitForLoadState("networkidle");
    voiceReplyMode = "ready";
    mode = "ready";
    readinessDelay = 0;
    await entry().click();
    await expect(dialog()).toBeVisible();
    await expect
      .poll(() =>
        pageObject.evaluate((key) => !!localStorage.getItem(key), hintKey),
      )
      .toBe(true);
    await pageObject.keyboard.press("Escape");
    pass(
      "A voice denial clears the hint before an immediate follow-on status read can hide it",
    );
  }
  await pageObject.evaluate((key) => {
    const h = JSON.parse(localStorage.getItem(key));
    h.checkedAt = Date.now() - 6 * 60 * 60 * 1000;
    localStorage.setItem(key, JSON.stringify(h));
  }, hintKey);
  const beforeRenewal = readinessReads;
  expiry = fixtureExpiry + 3600;
  await pageObject.reload({ waitUntil: "networkidle" });
  await pageObject.evaluate(() => window.dispatchEvent(new Event("focus")));
  await pageObject.waitForLoadState("networkidle");
  await entry().click();
  await expect(dialog()).toBeVisible();
  assert.equal(readinessReads, beforeRenewal);
  assert.equal(
    await pageObject.evaluate(() => window.__assistantCheckingShown),
    0,
  );
  await composer().fill("Keep navigation draft");
  await pageObject.keyboard.press("Escape");
  await pageObject
    .getByRole("link", { name: "Account fixture", exact: true })
    .click();
  await entry().click();
  await expect(composer()).toHaveValue("Keep navigation draft");
  assert.equal(readinessReads, beforeRenewal);
  await pageObject.reload({ waitUntil: "networkidle" });
  await entry().click();
  await expect(composer()).toHaveValue("");
  assert.equal(readinessReads, beforeRenewal);
  assert.equal(
    await pageObject.evaluate(() => window.__assistantCheckingShown),
    0,
  );
  pass(
    "Session eligibility survives six hours, token renewal, navigation and reload without a Checking flash or eligibility GET",
  );
  const beforeNewLogin = readinessReads;
  await composer().fill("Private previous-login draft");
  loginContext = "e".repeat(64);
  await pageObject.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog()).toHaveCount(0);
  await entry().click();
  await expect(dialog()).toBeVisible();
  await expect(composer()).toHaveValue("");
  assert.equal(
    readinessReads,
    beforeNewLogin + 1,
    "A real new login must check once even for the same account",
  );
  pass(
    "A new login context clears old private memory and cannot reuse the prior login's eligibility",
  );
  mode = "nonpremium";
  const deniedPosts = posts;
  await composer().fill("Denied private request");
  await pageObject.keyboard.press("Enter");
  await expect(composer()).toHaveCount(0);
  await expect
    .poll(() =>
      pageObject.evaluate((key) => localStorage.getItem(key), hintKey),
    )
    .toBe(null);
  assert.equal(posts, deniedPosts);
  pass(
    "A cached session UI cannot bypass a fresh denied Send and denial clears the hint",
  );
  mode = "ready";
  loginContext = "d".repeat(64);
  await pageObject.goto(base + "/coach", { waitUntil: "networkidle" });
  await entry().click();
  await expect(dialog()).toBeVisible();
  await expect
    .poll(() =>
      pageObject.evaluate((key) => !!localStorage.getItem(key), hintKey),
    )
    .toBe(true);
  const signoutSibling = await pageObject.context().newPage();
  signoutSibling.on("pageerror", (error) => errors.push(error.message));
  await signoutSibling.goto(base + "/coach", { waitUntil: "networkidle" });
  await signoutSibling.locator(".assistant-entry:visible").click();
  const signoutDialog = signoutSibling.getByRole("dialog", {
    name: "MovX AI",
  });
  await expect(signoutDialog).toBeVisible();
  sessionStatus = "signed-out";
  await pageObject.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog()).toHaveCount(0);
  await expect(signoutDialog).toHaveCount(0);
  await expect
    .poll(() =>
      pageObject.evaluate((key) => localStorage.getItem(key), hintKey),
    )
    .toBe(null);
  await signoutSibling.close();
  pass(
    "Sign-out removes shared eligibility and private interfaces in both tabs",
  );
  const stored = await pageObject.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
    url: location.href,
  }));
  assert.ok(!JSON.stringify(stored).includes("Private draft"));
  assert.ok(!JSON.stringify(stored).includes("Your coach setup"));
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(output, "results.json"),
    JSON.stringify(
      {
        checks,
        errors,
        posts,
        voicePosts,
        audioMetadata: voiceAudio,
        syntheticMicrophone: voiceMode,
        storage: stored,
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise((r) => {
      server.once("exit", r);
      setTimeout(r, 5000).unref();
    });
    if (server.exitCode === null) server.kill("SIGKILL");
  }
  await writeFile(path.join(output, "server.log"), log);
  await rm(scratch, { recursive: true, force: true });
  await writeFile(
    path.join(output, "recovery.json"),
    JSON.stringify({ scratch, base, cleaned: true }, null, 2),
  );
}
