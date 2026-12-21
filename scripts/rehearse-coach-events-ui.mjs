// Explicit isolated UI/action fixtures only: no .env, Docker, hosted calls or migrations.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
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
import { chromium } from "@playwright/test";

const root = process.cwd();
const checkout = await mkdtemp(path.join(tmpdir(), "movx-dev0239-ui-"));
const output = path.join(root, "test-results/dev0239-ui");
const base = "http://127.0.0.1:3139";
const original = "33333333-3333-4333-8333-333333333333";
const own = [
  "src",
  "tests",
  "src/app/coach/events",
  "src/features/coach-events",
  "src/features/events/event-ui.tsx",
  "src/features/events/event-contract.ts",
  "src/domain/group-sessions.ts",
  "src/events/contracts.ts",
  "src/server/group-sessions/owner-service.ts",
  "src/features/coaches/coach-workspace-navigation.tsx",
  "tests/fixtures/coach-events-auth.ts",
  "tests/fixtures/coach-events-owner-service.ts",
];
let server,
  browser,
  page,
  log = "";
const report = (text) => console.log(`PASS ${text}`);
try {
  await mkdir(output, { recursive: true });
  execFileSync("tar", ["-xf", "-", "-C", checkout], {
    input: execFileSync("git", ["archive", "HEAD"], {
      cwd: root,
      maxBuffer: 100 * 1024 * 1024,
    }),
  });
  for (const name of own) {
    await mkdir(path.dirname(path.join(checkout, name)), { recursive: true });
    await cp(path.join(root, name), path.join(checkout, name), {
      recursive: true,
    });
  }
  await symlink(
    path.join(root, "node_modules"),
    path.join(checkout, "node_modules"),
    "dir",
  );
  await mkdir(path.join(checkout, "src/tests-fixtures"), { recursive: true });
  await cp(
    path.join(root, "tests/fixtures/coach-events-auth.ts"),
    path.join(checkout, "src/tests-fixtures/coach-events-auth.ts"),
  );
  const fixture = (
    await readFile(
      path.join(root, "tests/fixtures/coach-events-owner-service.ts"),
      "utf8",
    )
  ).replace('"./coach-events-auth"', '"@/tests-fixtures/coach-events-auth"');
  await writeFile(
    path.join(checkout, "src/server/group-sessions/owner-service.ts"),
    fixture,
  );
  for (const name of [
    "src/app/layout.tsx",
    "src/app/api/auth/actor/route.ts",
  ]) {
    const target = path.join(checkout, name);
    let text = await readFile(target, "utf8");
    text = text.replace(
      'from "@/server/authorization/service"',
      'from "@/tests-fixtures/coach-events-auth"',
    );
    if (name.endsWith("layout.tsx"))
      text = text.replace(
        "<Shell>{children}</Shell>",
        '<aside style={{padding:12,background:"#fff2cc"}}>Explicit isolated UI fixture — no database or real saves</aside><Shell>{children}</Shell>',
      );
    await writeFile(target, text);
  }
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/SUPABASE|DATABASE|MOVX|AUTH|NEXT_PUBLIC|DEV0239/.test(key),
    ),
  );
  env.NEXT_TELEMETRY_DISABLED = "1";
  env.DEV0239_FIXTURE_STORE = path.join(checkout, "fixture-state.json");
  const built = execFileSync("npm", ["run", "build", "--", "--webpack"], {
    cwd: checkout,
    env,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  await writeFile(path.join(output, "build.log"), built);
  report("production fixture build");
  server = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3139",
    ],
    { cwd: checkout, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (data) => {
      log = (log + data.toString()).slice(-16000);
    });
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null)
      throw new Error(`Fixture server exited: ${log.slice(-2500)}`);
    try {
      if ((await fetch(`${base}/coach/events`)).ok) break;
    } catch {}
    if (attempt === 119)
      throw new Error(`Fixture server unavailable: ${log.slice(-2500)}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1100 },
  });
  page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.setDefaultNavigationTimeout(60000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const descriptionRequests = [];
  await page.route("**/api/coach/session-description", async (route) => {
    const input = route.request().postDataJSON();
    descriptionRequests.push(input);
    if (input.name === "Fixture event")
      return route.fulfill({ status: 503, json: { status: "disabled" } });
    return route.fulfill({
      json: {
        status: "ready",
        description: "Sharpen your footwork and bring wraps.",
      },
    });
  });
  const cookie = async (name, value) =>
    context.addCookies([{ name: `dev0239-${name}`, value, url: base }]);
  const open = async (href = "/coach/events") => {
    await page.goto(base + href, { waitUntil: "domcontentloaded" });
    await page.getByRole("main").waitFor();
  };
  const editorSection = (title) =>
    page.locator(".session-creation-disclosure > summary").filter({
      has: page.getByText(title, { exact: true }),
    });
  const expand = async (title) => {
    await page.locator("form[data-mobile-view]").waitFor();
    const summary = editorSection(title);
    if ((await summary.locator("..").getAttribute("open")) === null)
      await summary.press("Enter");
  };
  const expectFullScreenEditor = async () => {
    const main = page.locator(".coach-creation-shell > main");
    await main.waitFor();
    assert.ok(
      await main.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.x === 0 && Math.abs(bounds.width - innerWidth) <= 2;
      }),
    );
    assert.equal(
      await page
        .locator(
          ".authenticated-sidebar, .authenticated-topbar, .authenticated-mobile-nav, .authenticated-app-footer",
        )
        .count(),
      0,
    );
    assert.equal(
      await page.locator(".assistant-entry-floating").isVisible(),
      false,
    );
  };
  const decision = async (label) => {
    const button = page.getByRole("button", { name: label, exact: true });
    const ack = page
      .locator("form")
      .filter({ has: button })
      .getByRole("checkbox");
    if (await ack.count()) await ack.check();
    await button.click();
  };
  await open();
  await page
    .getByRole("heading", { name: "Activities", exact: true })
    .waitFor();
  assert.equal(await page.locator(".group-history-card").count(), 20);
  await page.getByRole("link", { name: "More sessions", exact: true }).click();
  await page.waitForURL(/afterAt=/);
  assert.equal(await page.locator(".group-history-card").count(), 4);
  await page
    .getByRole("link", { name: "Back to first page", exact: true })
    .click();
  report("bounded owner inventory, canonical cursor and first-page recovery");
  const create = page.locator(".coach-activities-heading summary");
  const classOption = page.getByRole("link", { name: /^Class\b/ });
  const eventOption = page.getByRole("link", { name: /^Event\b/ });
  const sidebar = page.getByRole("navigation", {
    name: "Main navigation",
    exact: true,
  });
  const sidebarCreate = sidebar.getByLabel("Create a class or event");
  assert.equal(
    await sidebar.getByRole("link").first().innerText(),
    "Activities",
  );
  assert.equal(
    await sidebar
      .getByRole("link", { name: "Activities", exact: true })
      .getAttribute("aria-current"),
    "page",
  );
  await sidebarCreate.press("Enter");
  await page.keyboard.press("Tab");
  assert.equal(
    await sidebar
      .getByRole("link", { name: "Class", exact: true })
      .evaluate((link) => link === document.activeElement),
    true,
  );
  assert.equal(
    await sidebar
      .getByRole("link", { name: "Event", exact: true })
      .getAttribute("href"),
    "/coach/events/new?kind=event",
  );
  const sidebarMenu = sidebar.locator(".booking-site-session-choices");
  await sidebar.locator('ul[style*="position: fixed"]').waitFor();
  assert.equal(
    await sidebarMenu.getByText("Create", { exact: true }).isVisible(),
    true,
  );
  const [sidebarBox, sidebarCreateBox, sidebarMenuBox] = await Promise.all([
    page.locator(".authenticated-sidebar").boundingBox(),
    sidebarCreate.boundingBox(),
    sidebarMenu.boundingBox(),
  ]);
  assert.ok(sidebarBox && sidebarCreateBox && sidebarMenuBox);
  assert.ok(
    Math.abs(sidebarMenuBox.x - (sidebarBox.x + sidebarBox.width + 8)) <= 1,
  );
  assert.ok(Math.abs(sidebarMenuBox.y - sidebarCreateBox.y) <= 1);
  await page.screenshot({ path: path.join(output, "activities-sidebar.png") });
  const desktopViewport = page.viewportSize();
  await page.setViewportSize({ width: 900, height: 255 });
  await page.waitForFunction(() => {
    const menu = document.querySelector(
      ".coach-activities-nav-row details[open] ul",
    );
    const panel = menu?.closest("aside");
    if (!menu || !panel) return false;
    const { left, top, bottom } = menu.getBoundingClientRect();
    return (
      Math.abs(left - panel.getBoundingClientRect().right - 8) <= 1 &&
      top >= 0 &&
      bottom <= innerHeight
    );
  });
  await page.setViewportSize(desktopViewport);
  await page.keyboard.press("Escape");
  assert.equal(await sidebarMenu.isVisible(), false);
  assert.equal(
    await sidebarCreate.evaluate(
      (summary) => summary === document.activeElement,
    ),
    true,
  );
  await create.waitFor();
  assert.equal(await create.locator(".lucide-plus").count(), 1);
  assert.equal(await classOption.isVisible(), false);
  await create.press("Enter");
  await page.keyboard.press("Tab");
  assert.equal(
    await classOption.evaluate((link) => link === document.activeElement),
    true,
  );
  assert.equal(
    await eventOption.getAttribute("href"),
    "/coach/events/new?kind=event",
  );
  await page.keyboard.press("Escape");
  assert.equal(await classOption.isVisible(), false);
  assert.equal(
    await create.evaluate((summary) => summary === document.activeElement),
    true,
  );
  await create.press("Enter");
  await page.screenshot({ path: path.join(output, "activities-desktop.png") });
  await sidebarCreate.press("Enter");
  await sidebar.getByRole("link", { name: "Class", exact: true }).click();
  await page.waitForURL(/draftId=.*&kind=class$/);
  const newPath = new URL(page.url()).pathname + new URL(page.url()).search;
  await page.getByRole("heading", { name: "Create a group class" }).waitFor();
  await expectFullScreenEditor();
  const className = page.getByLabel("Session title", { exact: true });
  assert.equal(await className.getAttribute("placeholder"), "Enter class name");
  const cover = page.locator(".session-creation-preview-cover");
  const [nameBox, coverBox] = await Promise.all([
    className.boundingBox(),
    cover.boundingBox(),
  ]);
  assert.ok(nameBox && coverBox && coverBox.x > nameBox.x + nameBox.width);
  assert.ok(Math.abs(coverBox.width / coverBox.height - 4 / 5) <= 0.02);
  await page
    .getByText("Save a draft to add your photo.", { exact: true })
    .waitFor();
  await page.screenshot({
    path: path.join(output, "create-class-desktop.png"),
    fullPage: true,
  });
  await page
    .getByRole("link", { name: "Back to Activities", exact: true })
    .press("Enter");
  await page.waitForURL(base + "/coach/events");
  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .waitFor();
  await open(newPath);
  await expectFullScreenEditor();
  await page
    .getByLabel("Session title", { exact: true })
    .fill("Fixture new footwork");
  await page
    .getByRole("complementary", { name: "Booking page preview" })
    .getByRole("heading", { name: "Fixture new footwork" })
    .waitFor();
  assert.equal(await page.getByLabel("Intended level").count(), 0);
  assert.equal(
    await editorSection("Date & time").locator("..").getAttribute("open"),
    null,
  );
  assert.equal(
    await editorSection("Participants & price")
      .locator("..")
      .getAttribute("open"),
    null,
  );
  await page
    .getByRole("button", { name: "Publish", exact: true })
    .press("Enter");
  await page.getByLabel("Starts at", { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("name")),
    "startsAt",
  );
  await page.getByLabel("Visibility, Everyone").click();
  await page.getByText("Community", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await expand("Description");
  const classDescription = page.getByLabel("Description", { exact: true });
  await classDescription.fill("Practice the basics at your own pace.");
  await page
    .getByRole("button", { name: "Write with AI", exact: true })
    .press("Enter");
  const classComposer = page.getByRole("dialog", { name: "Write with AI" });
  const casual = classComposer.getByRole("radio", {
    name: "Casual",
    exact: true,
  });
  await casual.waitFor();
  assert.ok(await casual.isChecked());
  assert.ok(
    await classComposer
      .getByRole("radio", { name: "Standard", exact: true })
      .isChecked(),
  );
  assert.ok(
    await classComposer
      .getByRole("radio")
      .evaluateAll((choices) =>
        choices.every((choice) => choice.form === null),
      ),
  );
  const generate = classComposer.getByRole("button", {
    name: "Generate draft",
    exact: true,
  });
  const experience = classComposer.getByLabel("Tell us about your experience");
  assert.ok(await generate.isDisabled());
  await experience.fill(" \n ");
  assert.ok(await generate.isDisabled());
  await casual.press("ArrowRight");
  assert.ok(
    await classComposer
      .getByRole("radio", { name: "Funny", exact: true })
      .isChecked(),
  );
  await classComposer
    .getByRole("radio", { name: "Detailed", exact: true })
    .press("Space");
  await experience.fill("Footwork drills for beginners. Bring wraps.");
  await generate.press("Enter");
  await classComposer
    .getByText("Sharpen your footwork and bring wraps.")
    .waitFor();
  assert.equal(
    await classDescription.inputValue(),
    "Practice the basics at your own pace.",
  );
  const [classRequest] = descriptionRequests;
  assert.match(classRequest.requestId, /^[0-9a-f-]{36}$/u);
  assert.deepEqual(classRequest, {
    requestId: classRequest.requestId,
    format: "group",
    name: "Fixture new footwork",
    description: "Practice the basics at your own pace.",
    tone: "funny",
    length: "detailed",
    notes: "Footwork drills for beginners. Bring wraps.",
  });
  await classComposer.getByRole("button", { name: "Use draft" }).press("Enter");
  assert.equal(
    await classDescription.inputValue(),
    "Sharpen your footwork and bring wraps.",
  );
  await page.getByRole("button", { name: "Undo AI draft" }).press("Enter");
  assert.equal(
    await classDescription.inputValue(),
    "Practice the basics at your own pace.",
  );
  report(
    "Class AI choices work by keyboard, leave the parent form intact, require experience, and preview/apply/undo the exact fixture response",
  );
  await page
    .getByLabel("Description", { exact: true })
    .fill("Literal <script>text</script> — bring gloves.");
  await page.getByLabel("Starts at", { exact: true }).fill("2027-07-21T18:00");
  await page.getByLabel("Ends at", { exact: true }).fill("2027-07-21T19:30");
  await page
    .getByLabel("Coach decision deadline", { exact: true })
    .fill("2027-07-20T18:00");
  await expand("Participants & price");
  await page.getByLabel("Minimum participants", { exact: true }).fill("9");
  await page.getByLabel("Maximum participants", { exact: true }).fill("8");
  await page
    .getByLabel("Price per person (EUR)", { exact: true })
    .fill("15.50");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Check all fields" })
    .waitFor();
  assert.equal(
    await page.getByLabel("Session title", { exact: true }).inputValue(),
    "Fixture new footwork",
  );
  await page.getByLabel("Minimum participants", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.waitForURL(/\/coach\/events\/[a-f0-9-]{36}$/);
  const savedPath = new URL(page.url()).pathname;
  await page
    .getByRole("heading", { name: "Draft session", exact: true })
    .waitFor();
  assert.match(await page.locator("main").innerText(), /€15.50 per person/);
  assert.match(await page.locator("main").innerText(), /18:00/);
  assert.equal(await page.locator("main script").count(), 0);
  report(
    "draft validation retains fields; real Server Action redirects to saved draft with Berlin time, literal description and exact EUR terms (fixture service)",
  );
  await page.getByRole("link", { name: "Edit draft", exact: true }).click();
  await page
    .getByLabel("Session title", { exact: true })
    .fill("Fixture reviewed footwork");
  await cookie("fault", "save-conflict");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "session, roster" })
    .waitFor();
  assert.equal(
    await page.getByLabel("Session title", { exact: true }).inputValue(),
    "Fixture reviewed footwork",
  );
  await cookie("fault", "none");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.waitForURL(base + savedPath);
  await cookie("fault", "schedule-conflict");
  await decision("Submit");
  await page.waitForURL(/issue=schedule-conflict/);
  await page
    .getByRole("alert")
    .filter({ hasText: "overlaps your private availability" })
    .waitFor();
  assert.equal(
    await page.getByRole("link", { name: "Edit draft", exact: true }).count(),
    1,
  );
  await cookie("fault", "venue-changed");
  await open(savedPath);
  await decision("Submit");
  await page.waitForURL(/issue=venue-changed/);
  await page.getByRole("alert").filter({ hasText: "venue changed" }).waitFor();
  await cookie("fault", "none");
  await open(savedPath);
  await decision("Submit");
  await page.waitForURL(base + savedPath);
  await page
    .getByRole("heading", { name: "Published session", exact: true })
    .waitFor();
  assert.equal(
    await page.getByRole("link", { name: "Edit draft", exact: true }).count(),
    0,
  );
  await open(savedPath + "/edit");
  assert.equal(new URL(page.url()).pathname, savedPath);
  report(
    "stale saves retain proposed fields; publication conflict/venue recovery and frozen published terms",
  );
  for (const fault of ["schedule-conflict", "save-lost", "publish-lost"]) {
    await cookie("fault", fault);
    await open("/coach/events/new");
    await page
      .getByLabel("Session title", { exact: true })
      .fill("Direct Submit " + fault);
    await expand("Date & time");
    await page
      .getByLabel("Starts at", { exact: true })
      .fill("2027-09-21T18:00");
    await page.getByLabel("Ends at", { exact: true }).fill("2027-09-21T19:00");
    await page
      .getByLabel("Coach decision deadline", { exact: true })
      .fill("2027-09-20T18:00");
    const formPath = page.url();
    await page.getByRole("button", { name: "Publish", exact: true }).focus();
    await page.keyboard.press("Enter");
    if (fault === "schedule-conflict") {
      await page
        .getByRole("alert")
        .filter({ hasText: "overlaps your private availability" })
        .waitFor();
      assert.equal(page.url(), formPath);
      assert.equal(
        await page.getByLabel("Session title", { exact: true }).isEnabled(),
        true,
      );
      await cookie("fault", "none");
      await page.getByRole("button", { name: "Publish", exact: true }).click();
    } else {
      const retry = page.getByRole("button", {
        name: "Retry same submission",
        exact: true,
      });
      await retry.waitFor();
      assert.equal(
        await page.getByLabel("Session title", { exact: true }).isDisabled(),
        true,
      );
      await retry.click();
    }
    await page
      .getByRole("heading", { name: "Published session", exact: true })
      .waitFor();
    const store = JSON.parse(await readFile(env.DEV0239_FIXTURE_STORE, "utf8"));
    assert.equal(
      Object.values(store).filter((x) => x.title === "Direct Submit " + fault)
        .length,
      1,
      "Recovery retains one original group",
    );
  }
  await cookie("fault", "none");
  report(
    "direct Submit handles known publication conflict and lost draft/publication responses without duplicate groups",
  );
  await open(`/coach/events/${original}`);
  await cookie("fault", "approval");
  await page.reload();
  for (const width of [320, 375, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    const layout = await page.evaluate(() => ({
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      items: [...document.querySelectorAll("body *")]
        .map((el) => ({
          tag: el.tagName,
          cls: el.className,
          right: el.getBoundingClientRect().right,
          left: el.getBoundingClientRect().left,
          width: el.getBoundingClientRect().width,
          text: el.textContent?.slice(0, 100),
        }))
        .filter((el) => el.right > innerWidth + 0.5 || el.left < -0.5),
    }));
    if (layout.scrollWidth > layout.width)
      await writeFile(
        path.join(output, `layout-${width}.json`),
        JSON.stringify(layout, null, 2),
      );
    assert.equal(
      layout.scrollWidth > layout.width,
      false,
      `Pending approval controls at ${width}`,
    );
    assert.equal(
      await page
        .getByRole("button", { name: "Approve participant", exact: true })
        .count(),
      2,
    );
    await page.screenshot({
      path: path.join(output, `pending-approval-${width}.png`),
      fullPage: true,
    });
  }
  await cookie("fault", "none");
  await page.reload();
  report("pending participant controls and long names fit 320/375/1440 widths");
  await decision("Confirm session");
  await page.getByText("Confirmed by coach", { exact: true }).waitFor();
  await cookie("fault", "withdrawn");
  await page.reload();
  assert.match(await page.locator("main").innerText(), /1 of 8/);
  await page.getByText("Confirmed by coach", { exact: true }).waitFor();
  await cookie("fault", "long-roster");
  await page.reload();
  assert.equal(await page.locator(".coach-event-roster li").count(), 50);
  assert.equal(await page.locator(".coach-event-roster img").count(), 0);
  assert.doesNotMatch(
    await page.locator(".coach-event-roster").innerText(),
    /@/,
  );
  await page
    .getByRole("link", { name: "More participants", exact: true })
    .click();
  await page.waitForURL(/afterAt=/);
  assert.equal(await page.locator(".coach-event-roster li").count(), 1);
  await cookie("fault", "none");
  await open(`/coach/events/${original}`);
  await cookie("actor", "suspended");
  await page.reload();
  assert.equal(
    await page
      .getByRole("button", { name: "Confirm session", exact: true })
      .count(),
    0,
  );
  await decision("Cancel session");
  await page.getByText("Cancelled", { exact: true }).waitFor();
  assert.match(
    await page.locator(".coach-event-roster").innerText(),
    /Session cancelled/,
  );
  report(
    "manual confirmation, retained confirmation after withdrawals, 50-item private roster and suspended cancellation",
  );
  await cookie("actor", "owner");
  await cookie("fault", "under-minimum");
  await open(savedPath);
  assert.equal(
    await page
      .getByRole("button", { name: "Confirm session", exact: true })
      .count(),
    0,
  );
  await cookie("fault", "deadline");
  await page.reload();
  await page.getByText("Not confirmed", { exact: true }).waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Confirm session", exact: true })
      .count(),
    0,
  );
  for (const actor of ["other", "athlete", "applicant"]) {
    await cookie("actor", actor);
    await open(`/coach/events/${original}`);
    await page
      .getByRole("heading", {
        name: "This session is not available to this account",
        exact: true,
      })
      .waitFor();
    assert.equal(await page.locator(".coach-event-roster").count(), 0);
  }
  await cookie("actor", "suspended");
  await cookie("fault", "none");
  await open();
  await page
    .getByRole("heading", { name: "Activities", exact: true })
    .waitFor();
  assert.equal(await create.count(), 0);
  assert.equal(await sidebarCreate.count(), 0);
  await cookie("actor", "owner");
  await cookie("fault", "unavailable");
  await open();
  await page
    .getByRole("heading", {
      name: "Activities could not be verified",
      exact: true,
    })
    .waitFor();
  assert.equal(
    await page.getByText("No group sessions yet", { exact: true }).count(),
    0,
  );
  await cookie("fault", "none");
  await open(newPath);
  await page
    .getByLabel("Session title", { exact: true })
    .fill("Account switch attempt");
  await expand("Date & time");
  await page.getByLabel("Starts at", { exact: true }).fill("2027-08-01T18:00");
  await page.getByLabel("Ends at", { exact: true }).fill("2027-08-01T19:00");
  await page
    .getByLabel("Coach decision deadline", { exact: true })
    .fill("2027-07-31T18:00");
  await cookie("actor", "other");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "signed-in account changed" })
    .waitFor();
  assert.equal(
    await page.getByLabel("Session title", { exact: true }).count(),
    0,
  );
  report(
    "minimum/deadline/other-owner/applicant denial, unavailable versus empty and old-account submission rejection (explicit fixtures)",
  );
  await cookie("actor", "owner");
  await cookie("fault", "none");
  const deletedPath = "/coach/events/55555555-5555-4555-8555-000000000001";
  await open(deletedPath);
  await decision("Delete draft");
  await page.waitForURL(base + "/coach/events");
  await open(deletedPath);
  await page
    .getByRole("heading", {
      name: "This session is not available to this account",
      exact: true,
    })
    .waitFor();
  report(
    "acknowledged draft deletion returns to inventory and cannot expose a deleted draft",
  );
  await page.setViewportSize({ width: 375, height: 900 });
  await open("/coach/events/new?kind=class");
  await page.getByRole("heading", { name: "Create a group class" }).waitFor();
  await page
    .getByRole("button", { name: "Edit session", exact: true })
    .waitFor();
  await expectFullScreenEditor();
  const actions = page.locator(
    ".coach-event-creation .coach-event-editor-footer",
  );
  assert.equal(
    await actions.evaluate((element) => getComputedStyle(element).position),
    "sticky",
  );
  const actionBounds = await actions.boundingBox();
  assert.ok(actionBounds && actionBounds.y >= 0);
  assert.ok(
    actionBounds.y + actionBounds.height <=
      (page.viewportSize()?.height ?? 0) + 2,
  );
  await page
    .getByLabel("Session title", { exact: true })
    .fill("Mobile fixture class");
  await expand("Date & time");
  await page.locator('select[name="recurrenceMode"]').selectOption("weekly");
  await page.getByLabel("Last date in the series").fill("2027-08-20");
  const tuesday = page.getByRole("checkbox", { name: "Tue" });
  await tuesday.check();
  const weekdayBox = await tuesday.boundingBox();
  assert.ok(weekdayBox && weekdayBox.height <= 20);
  const previewButton = page.getByRole("button", {
    name: "Booking preview",
    exact: true,
  });
  await previewButton.press("Enter");
  assert.equal(await previewButton.getAttribute("aria-pressed"), "true");
  const mobilePreview = page.getByRole("complementary", {
    name: "Booking page preview",
  });
  await mobilePreview
    .getByRole("heading", { name: "Mobile fixture class" })
    .waitFor();
  assert.equal(
    await page.getByLabel("Session title", { exact: true }).isVisible(),
    false,
  );
  await page.screenshot({
    path: path.join(output, "create-class-mobile-preview.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Edit session", exact: true })
    .press("Enter");
  assert.equal(
    await page.getByLabel("Session title", { exact: true }).inputValue(),
    "Mobile fixture class",
  );
  assert.equal(
    await page.getByLabel("Last date in the series").inputValue(),
    "2027-08-20",
  );
  assert.equal(
    await page.getByRole("checkbox", { name: "Tue" }).isChecked(),
    true,
  );
  assert.equal(await mobilePreview.isVisible(), false);
  await page.screenshot({
    path: path.join(output, "create-class-mobile-edit.png"),
    fullPage: true,
  });
  await open();
  const mobileNavigation = page.getByRole("navigation", {
    name: "Mobile navigation",
    exact: true,
  });
  assert.equal(
    await mobileNavigation.getByRole("link").first().getAttribute("aria-label"),
    "Activities",
  );
  assert.equal(await sidebarCreate.isVisible(), false);
  await create.press("Enter");
  const activityMenu = page.locator(
    ".coach-activities-heading .booking-site-session-choices",
  );
  const activityMenuBox = await activityMenu.boundingBox();
  const phoneWidth = page.viewportSize().width;
  assert.ok(activityMenuBox && activityMenuBox.x >= 0);
  assert.ok(activityMenuBox.x + activityMenuBox.width <= phoneWidth);
  await page.screenshot({ path: path.join(output, "activities-mobile.png") });
  await eventOption.press("Enter");
  await page.waitForURL(/draftId=.*&kind=event$/);
  await page.getByRole("heading", { name: "Create an event" }).waitFor();
  await expectFullScreenEditor();
  assert.equal(
    await page
      .getByLabel("Session title", { exact: true })
      .getAttribute("placeholder"),
    "Enter event name",
  );
  await page
    .getByRole("button", { name: "Booking preview", exact: true })
    .press("Enter");
  await page.getByRole("heading", { name: "Untitled event" }).waitFor();
  await page
    .getByRole("button", { name: "Edit session", exact: true })
    .press("Enter");
  await expand("Date & time");
  assert.equal(await page.locator('select[name="recurrenceMode"]').count(), 0);
  await page.getByLabel("Coach decision deadline", { exact: true }).waitFor();
  await page.getByLabel("Session title", { exact: true }).fill("Fixture event");
  await expand("Description");
  const eventDescription = page.getByLabel("Description", { exact: true });
  await eventDescription.fill("A relaxed afternoon workshop.");
  await page
    .getByRole("button", { name: "Write with AI", exact: true })
    .press("Enter");
  const eventComposer = page.getByRole("dialog", { name: "Write with AI" });
  const eventExperience = eventComposer.getByLabel(
    "Tell us about your experience",
  );
  await eventExperience.waitFor();
  assert.ok(
    await eventComposer
      .getByRole("radio", { name: "Casual", exact: true })
      .isChecked(),
  );
  assert.ok(
    await eventComposer
      .getByRole("radio", { name: "Standard", exact: true })
      .isChecked(),
  );
  assert.ok(
    await eventComposer.evaluate(
      (dialog) => dialog.scrollWidth <= dialog.clientWidth + 1,
    ),
  );
  await eventExperience.fill(
    "A small workshop with a warm-up and a padwork demonstration.",
  );
  await eventComposer
    .getByRole("button", { name: "Generate draft" })
    .press("Enter");
  await eventComposer
    .getByRole("status")
    .filter({ hasText: "AI drafting is unavailable" })
    .waitFor();
  await page.keyboard.press("Escape");
  await eventComposer.waitFor({ state: "hidden" });
  assert.equal(
    await eventDescription.inputValue(),
    "A relaxed afternoon workshop.",
  );
  report(
    "Event offers the same three AI inputs on a phone and preserves manual text when drafting is disabled",
  );
  await open("/coach/events/new?kind=invalid");
  await page
    .getByRole("alert")
    .filter({ hasText: "not available to this account" })
    .waitFor();
  await page
    .getByRole("link", { name: "Back to Activities", exact: true })
    .press("Enter");
  await page.waitForURL(base + "/coach/events");
  await page
    .getByRole("navigation", { name: "Mobile navigation", exact: true })
    .waitFor();
  report(
    "Activities opens its sidebar chooser alongside the plus on desktop and keeps it within a short viewport; keyboard and phone creation still return to Activities",
  );
  for (const width of [320, 375, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const route of [
      "/coach/events",
      newPath,
      `/coach/events/${original}`,
    ]) {
      await open(route);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth + 1,
        ),
        false,
        `${width} ${route}`,
      );
    }
    await page.screenshot({
      path: path.join(output, `detail-${width}.png`),
      fullPage: true,
    });
  }
  await page.keyboard.press("ControlOrMeta+Home");
  await page.reload();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    "main-content",
  );
  const native = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 375, height: 950 },
  });
  const np = await native.newPage();
  np.setDefaultTimeout(12000);
  await np.goto(`${base}/coach/events/new`);
  await np
    .getByLabel("Session title", { exact: true })
    .fill("Fixture native free session");
  await np.getByLabel("Starts at", { exact: true }).fill("2027-08-20T18:00");
  await np.getByLabel("Ends at", { exact: true }).fill("2027-08-20T19:00");
  await np
    .getByLabel("Coach decision deadline", { exact: true })
    .fill("2027-08-19T18:00");
  await np.getByLabel("Minimum participants", { exact: true }).fill("20");
  await np.getByRole("button", { name: "Save draft", exact: true }).focus();
  await np.keyboard.press("Enter");
  await np.getByRole("alert").filter({ hasText: "Check all fields" }).waitFor();
  assert.equal(
    await np.getByLabel("Session title", { exact: true }).inputValue(),
    "Fixture native free session",
  );
  await np.getByLabel("Minimum participants", { exact: true }).fill("2");
  await np.getByRole("button", { name: "Publish", exact: true }).focus();
  await np.keyboard.press("Enter");
  await np.waitForURL(/\/coach\/events\/[a-f0-9-]{36}$/);
  await np
    .getByRole("heading", { name: "Published session", exact: true })
    .waitFor();
  assert.match(await np.locator("main").innerText(), /Free/);
  const cancel = np.getByRole("button", {
    name: "Cancel session",
    exact: true,
  });
  await np
    .locator("form")
    .filter({ has: cancel })
    .getByRole("checkbox")
    .check();
  await cancel.focus();
  await np.keyboard.press("Enter");
  await np.getByText("Cancelled", { exact: true }).waitFor();
  await native.close();
  report(
    "five responsive widths, keyboard skip focus and no-JavaScript validation retention/direct Free publication/cancellation through native Enter submits",
  );
  assert.deepEqual(errors, []);
  console.log(
    "DEV0239 fixture rehearsal passed. No database/Auth persistence or hosted deployment is claimed.",
  );
} catch (error) {
  if (page)
    await page
      .screenshot({ path: path.join(output, "failure.png"), fullPage: true })
      .catch(() => {});
  console.error(log.slice(-3000));
  throw error;
} finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => server.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    if (server.exitCode === null) server.kill("SIGKILL");
  }
  await rm(checkout, { recursive: true, force: true });
}
