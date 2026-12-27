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
import { chromium, expect } from "@playwright/test";

const root = process.cwd();
const checkout = await mkdtemp(path.join(tmpdir(), "movx-dev0239-ui-"));
const output = path.join(root, "test-results/dev0239-ui");
const base = "http://127.0.0.1:3139";
const original = "33333333-3333-4333-8333-333333333333";
const own = [
  "src",
  "tests",
  "public/images/default-activity-preview.webp",
  "public/images/default-appointment-cover.webp",
  "public/images/default-event-cover.webp",
  "public/images/default-listing-cover.webp",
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
  const configFile = path.join(checkout, "next.config.ts");
  await writeFile(
    configFile,
    (await readFile(configFile, "utf8")).replace(
      "const nextConfig: NextConfig = {",
      "const nextConfig: NextConfig = { webpack(config) { config.cache = false; return config; },",
    ),
  );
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
  const eventDetail = path.join(checkout, "src/app/coach/events/[id]/page.tsx");
  await writeFile(
    eventDetail,
    (await readFile(eventDetail, "utf8"))
      .replace(
        'import { publicGroupSessions } from "@/server/group-sessions/service";',
        'import { fixturePublicGroupDetail as publicGroupSessions } from "@/server/group-sessions/owner-service";',
      )
      .replace(
        'import { currentEventBanner } from "@/server/group-sessions/banner-service";',
        'import { fixtureCurrentEventBanner as currentEventBanner } from "@/server/group-sessions/owner-service";',
      ),
  );
  const eventEditor = path.join(
    checkout,
    "src/app/coach/events/[id]/edit/page.tsx",
  );
  await writeFile(
    eventEditor,
    (await readFile(eventEditor, "utf8")).replace(
      'import { currentEventBanner } from "@/server/group-sessions/banner-service";',
      'import { fixtureCurrentEventBanner as currentEventBanner } from "@/server/group-sessions/owner-service";',
    ),
  );
  await cp(
    path.join(root, "tests/fixtures/gym-activity-publication.ts"),
    path.join(checkout, "src/tests-fixtures/gym-activity-publication.ts"),
  );
  for (const name of ["page.tsx", "actions.ts"]) {
    const gym = path.join(checkout, "src/app/gym-workspace", name);
    await writeFile(
      gym,
      (await readFile(gym, "utf8")).replace(
        'from "@/server/communities/gym-workspace-service"',
        'from "@/tests-fixtures/gym-activity-publication"',
      ),
    );
  }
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
  const photoFixture = path.join(root, "public/images/default-event-cover.webp");
  const eventPhotoRecords = new Map();
  const photoWrites = [];
  let rejectNextPhoto = false;
  await page.route("**/api/event-photos/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const slots = eventPhotoRecords.get(url.pathname) ?? [];
    eventPhotoRecords.set(url.pathname, slots);
    const slot = Number(url.searchParams.get("slot"));
    if (url.searchParams.has("v")) return route.fulfill({ path: photoFixture });
    const method = request.method();
    if (method === "POST" || method === "DELETE") {
      assert.ok(url.searchParams.has("slot") && slot >= 0 && slot <= 3);
      photoWrites.push({ path: url.pathname, method, slot });
      if (rejectNextPhoto && method === "POST") {
        rejectNextPhoto = false;
        return route.fulfill({ status: 503, json: { status: "unavailable" } });
      }
      const current = slots.find((item) => item.slot === slot);
      assert.equal(request.headers()["if-match"], `"${current?.revision ?? 0}"`);
      const revision = (current?.revision ?? 0) + 1;
      url.searchParams.set("v", String(revision));
      const next = {
        slot, revision, image: method === "POST"
          ? { url: url.pathname + url.search, width: 1200, height: 802 }
          : null,
      };
      slots.splice(0, slots.length, ...slots.filter((item) => item.slot !== slot), next);
    }
    return route.fulfill({ json: {
      status: method === "GET" ? "ready" : "saved",
      media: { editable: true, photos: slots },
      cleanupPending: false,
    } });
  });
  let failEventCover = false;
  await page.route(
    /\/api\/coach\/events\/[a-f0-9-]+\/banner\/(card|hero)\?v=1$/,
    (route) =>
      failEventCover
        ? route.fulfill({ status: 404 })
        : route.fulfill({
            path: path.join(root, "public/images/events-tug-of-war.jpg"),
          }),
  );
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
    const summary = editorSection(title);
    await summary.waitFor();
    if ((await summary.locator("..").getAttribute("open")) === null)
      await summary.press("Enter");
  };
  const fillStart = async (local) => {
    await page
      .getByLabel("Start date", { exact: true })
      .fill(local.slice(0, 10));
    await page
      .getByRole("combobox", { name: "Start time", exact: true })
      .selectOption(local.slice(11));
  };
  const timingButton = () =>
    page.getByRole("button", { name: /^Date and time/ });
  const timingDrawer = () =>
    page.getByRole("dialog", { name: "Date and time" });
  const pricingButton = () => page.getByRole("button", { name: /^Pricing/ });
  const pricingDrawer = () => page.getByRole("dialog", { name: "Pricing" });
  const capacityButton = () => page.getByRole("button", { name: /^Capacity/ });
  const capacityDrawer = () => page.getByRole("dialog", { name: "Capacity" });
  const fillEndpoint = async (drawer, name, local) => {
    await drawer.getByLabel(`${name} date`, { exact: true }).fill(local.slice(0, 10));
    await drawer.getByLabel(`${name} time`, { exact: true }).selectOption(local.slice(11));
  };
  const fillEventTiming = async (start, end, deadline) => {
    await timingButton().press("Enter");
    const drawer = timingDrawer();
    await fillEndpoint(drawer, "Starts at", start);
    await fillEndpoint(drawer, "Ends at", end);
    await drawer
      .getByLabel("Coach decision deadline", { exact: true })
      .fill(deadline);
    await drawer
      .getByRole("button", { name: "Save", exact: true })
      .press("Enter");
    await expect(drawer).toBeHidden();
  };
  const bookingPreview = () =>
    page.getByRole("complementary", { name: "Booking page preview" });
  const expectDefaultPreview = async (file = "default-activity-preview.webp") => {
    const preview = bookingPreview();
    const cover = preview.locator(".session-creation-preview-photo img");
    await expect(cover).toHaveAttribute("src", `/images/${file}`);
    await expect(cover).toHaveJSProperty("naturalWidth", 1200);
    await expect(
      preview.getByText("Let’s move together", { exact: true }),
    ).toBeVisible();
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
  const appointmentOption = page.getByRole("link", { name: /^Appointment\b/ });
  const classOption = page.getByRole("link", { name: /^Class\b/ });
  const eventOption = page.getByRole("link", { name: /^Event\b/ });
  const sidebar = page.getByRole("navigation", {
    name: "Main navigation",
    exact: true,
  });
  const sidebarCreate = sidebar.getByLabel("Create an activity");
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
      .getByRole("link", { name: /^Class\b/ })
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
  assert.equal(await appointmentOption.isVisible(), false);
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
  await expect(appointmentOption).toHaveAttribute(
    "href",
    "/coach/session-types?create=private",
  );
  await expect(classOption).toHaveAttribute("href", "/coach/events/new?kind=class");
  await page.keyboard.press("Escape");
  assert.equal(await appointmentOption.isVisible(), false);
  assert.equal(
    await create.evaluate((summary) => summary === document.activeElement),
    true,
  );
  await create.press("Enter");
  await page.screenshot({ path: path.join(output, "activities-desktop.png") });
  await sidebarCreate.press("Enter");
  await sidebar.getByRole("link", { name: "Event", exact: true }).click();
  await page.waitForURL(/draftId=.*&kind=event$/);
  const newPath = new URL(page.url()).pathname + new URL(page.url()).search;
  await page.getByRole("heading", { name: "Create an event" }).waitFor();
  await expectFullScreenEditor();
  const className = page.getByLabel("Session title", { exact: true });
  assert.equal(await className.getAttribute("placeholder"), "Enter event name");
  const cover = page.locator(".session-creation-preview-cover");
  await expectDefaultPreview("default-event-cover.webp");
  const photoBox = await cover.locator("img").boundingBox();
  const [nameBox, coverBox] = await Promise.all([
    className.boundingBox(),
    cover.boundingBox(),
  ]);
  assert.ok(nameBox && coverBox && coverBox.x > nameBox.x + nameBox.width);
  assert.ok(
    photoBox && Math.abs(photoBox.width / photoBox.height - 3 / 2) <= 0.02,
  );
  await expect(bookingPreview().getByLabel("Change cover", { exact: true })).toBeVisible();
  await expect(bookingPreview().getByLabel("Add photos", { exact: true })).toBeVisible();
  await page.screenshot({
    path: path.join(output, "create-event-desktop.png"),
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
  await expectDefaultPreview("default-event-cover.webp");
  assert.equal(await page.getByLabel("Intended level").count(), 0);
  await expect(timingDrawer()).toBeHidden();
  await expect(pricingDrawer()).toBeHidden();
  await expect(capacityDrawer()).toBeHidden();
  const sectionBounds = await Promise.all(
    [timingButton(), pricingButton(), capacityButton()].map((button) =>
      button.boundingBox(),
    ),
  );
  const [firstSection] = sectionBounds;
  assert.ok(
    firstSection &&
      sectionBounds.every(
        (rect) =>
          rect &&
          rect.x === firstSection.x &&
          rect.width === firstSection.width,
      ),
  );
  await page
    .getByRole("button", { name: "Publish", exact: true })
    .press("Enter");
  const drawer = timingDrawer();
  await expect(drawer).toBeVisible();
  const start = drawer.getByLabel("Starts at time", { exact: true });
  const end = drawer.getByLabel("Ends at time", { exact: true });
  for (const time of [start, end]) {
    await expect(time.locator('option:not([value=""])')).toHaveCount(96);
    await expect(time.locator('option[value="18:16"]')).toHaveCount(0);
    assert.ok(await time.evaluate((select) => [...select.options].every(({ value }) => !value || /:(00|15|30|45)$/.test(value))));
  }
  await drawer.getByLabel("Starts at date", { exact: true }).fill("2027-07-21");
  await fillEndpoint(drawer, "Ends at", "2027-07-21T19:30");
  await drawer
    .getByLabel("Coach decision deadline", { exact: true })
    .fill("2027-07-20T18:00");
  assert.equal(
    await start.evaluate((input) => input.validity.valueMissing),
    true,
  );
  await drawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(drawer).toBeVisible();
  await start.selectOption("18:15");
  await drawer
    .getByRole("button", { name: "Cancel", exact: true })
    .press("Enter");
  await expect(drawer).toBeHidden();
  await expect(timingButton()).toBeFocused();
  await expect(page.locator('input[name="startsAt"]')).toHaveValue("");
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
    "Event AI choices work by keyboard, leave the parent form intact, require experience, and preview/apply/undo the exact fixture response",
  );
  await page
    .getByLabel("Description", { exact: true })
    .fill("Literal <script>text</script> — bring gloves.");
  await fillEventTiming(
    "2027-07-21T18:00",
    "2027-07-21T19:30",
    "2027-07-20T18:00",
  );
  await pricingButton().press("Enter");
  const priceField = pricingDrawer().getByLabel("Price per person (EUR)", {
    exact: true,
  });
  await expect(priceField).toBeHidden();
  await pricingDrawer().getByRole("radio", { name: /^Paid/ }).press("Space");
  await priceField.pressSequentially("0.50");
  await pricingDrawer()
    .getByRole("button", { name: "Save", exact: true })
    .press("Enter");
  await expect(pricingDrawer()).toBeHidden();
  await expect(pricingButton()).toBeFocused();
  await expect(
    bookingPreview().getByText("€0.50 per person", { exact: true }),
  ).toBeVisible();
  await pricingButton().press("Enter");
  await priceField.fill("25.00");
  await pricingDrawer()
    .getByRole("button", { name: "Cancel", exact: true })
    .press("Enter");
  await expect(
    bookingPreview().getByText("€0.50 per person", { exact: true }),
  ).toBeVisible();
  await pricingButton().press("Enter");
  await pricingDrawer().getByRole("radio", { name: /^Free/ }).press("Space");
  await pricingDrawer()
    .getByRole("button", { name: "Save", exact: true })
    .press("Enter");
  await expect(
    bookingPreview().getByText("Free", { exact: true }),
  ).toBeVisible();
  await pricingButton().press("Enter");
  await pricingDrawer().getByRole("radio", { name: /^Paid/ }).press("Space");
  await priceField.fill("15.50");
  await pricingDrawer()
    .getByRole("button", { name: "Save", exact: true })
    .press("Enter");
  await expect(
    bookingPreview().getByText("€15.50 per person", { exact: true }),
  ).toBeVisible();
  await capacityButton().press("Enter");
  const minimum = capacityDrawer().getByLabel("Minimum participants", {
    exact: true,
  });
  await minimum.fill("9");
  await capacityDrawer()
    .getByLabel("Maximum participants", { exact: true })
    .fill("8");
  await capacityDrawer()
    .getByRole("button", { name: "Save", exact: true })
    .press("Enter");
  await expect(capacityDrawer().getByRole("alert")).toHaveText(
    "The minimum must be at or below the maximum.",
  );
  await minimum.fill("2");
  await capacityDrawer()
    .getByRole("button", { name: "Save", exact: true })
    .press("Enter");
  await expect(capacityDrawer()).toBeHidden();
  await expect(capacityButton()).toBeFocused();
  assert.equal(
    await page.getByLabel("Session title", { exact: true }).inputValue(),
    "Fixture new footwork",
  );
  await expect(bookingPreview()).toContainText("2–8 participants");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.waitForURL(/\/coach\/events\/[a-f0-9-]{36}$/);
  const savedPath = new URL(page.url()).pathname;
  await page
    .getByRole("heading", { name: "Draft session", exact: true })
    .waitFor();
  assert.equal(
    await page.getByRole("dialog", { name: "Your event is live!" }).count(),
    0,
  );
  assert.match(await page.locator("main").innerText(), /€15.50 per person/);
  assert.match(await page.locator("main").innerText(), /18:00/);
  assert.equal(await page.locator("main script").count(), 0);
  report(
    "pricing and capacity drawers stage and validate terms; the real Server Action saves exact Berlin times, cents and capacity (fixture service)",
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
  await open(savedPath + "/edit");
  const draftCover = bookingPreview().locator(
    ".session-creation-preview-photo img",
  );
  await expect
    .poll(async () => {
      const url = new URL(await draftCover.getAttribute("src"), base);
      return url.pathname + url.search;
    })
    .toBe(`/api${savedPath}/banner/card?v=1`);
  await expect
    .poll(() => draftCover.evaluate((img) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(
    bookingPreview().getByText("Let’s move together", { exact: true }),
  ).toHaveCount(0);
  const galleryControls = bookingPreview().getByRole("region", { name: "Activity photos" });
  const photoList = bookingPreview().getByRole("list", { name: "Additional photos" });
  await galleryControls.getByLabel("Add photos", { exact: true }).setInputFiles(Array(3).fill(photoFixture));
  await expect(photoList.getByRole("listitem")).toHaveCount(3);
  await expect(galleryControls.getByLabel("Add photos", { exact: true })).toHaveCount(0);
  await galleryControls.getByRole("button", { name: "Remove photo 2" }).press("Enter");
  await expect(photoList.getByRole("listitem")).toHaveCount(2);
  await open(savedPath + "/edit");
  await expect(photoList.getByRole("listitem")).toHaveCount(2);
  report("saved coach event accepts three photos in its preview rail and retains a gallery removal after reopening");
  await open(savedPath);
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
  const eventPublished = page.getByRole("dialog", {
    name: "Your event is live!",
  });
  await eventPublished.waitFor();
  const eventCover = eventPublished.locator(".listing-published-cover img");
  await expect(
    eventPublished.getByText("Let’s move together", { exact: true }),
  ).toHaveCount(0);
  await expect
    .poll(async () => {
      const url = new URL(await eventCover.getAttribute("src"), base);
      return url.pathname + url.search;
    })
    .toBe(`/api${savedPath}/banner/card?v=1`);
  await expect
    .poll(() => eventCover.evaluate((img) => img.naturalWidth))
    .toBeGreaterThan(0);
  assert.equal(
    await eventPublished
      .getByRole("link", { name: "View listing" })
      .getAttribute("href"),
    `/events/group-${savedPath.split("/").at(-1).replaceAll("-", "")}`,
  );
  await page.waitForURL(base + savedPath);
  await page.keyboard.press("Escape");
  await eventPublished.waitFor({ state: "hidden" });
  await page.reload();
  assert.equal(await eventPublished.count(), 0);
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
    failEventCover = fault === "save-lost";
    await cookie("fault", fault);
    await open("/coach/events/new");
    await page
      .getByLabel("Session title", { exact: true })
      .fill("Direct Submit " + fault);
    if (fault === "publish-lost") {
      await page.locator(".session-creation-audience summary").click();
      await page
        .getByRole("button", { name: /^Community Members of your community/ })
        .click();
    }
    await fillEventTiming(
      "2027-09-21T18:00",
      "2027-09-21T19:00",
      "2027-09-20T18:00",
    );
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
    await eventPublished.waitFor();
    if (fault === "save-lost") {
      await expect(
        eventPublished.getByText("Let’s move together", { exact: true }),
      ).toBeVisible();
      await expect(eventCover).toHaveAttribute(
        "src",
        /\/images\/default-event-cover\.webp$/,
      );
      await expect(eventCover).toHaveJSProperty("naturalWidth", 1200);
    }
    if (fault === "publish-lost") {
      assert.equal(
        await eventPublished.getByText(/Community members/).count(),
        1,
      );
      assert.equal(
        await eventPublished
          .getByRole("group", { name: "Share listing" })
          .count(),
        0,
      );
      assert.equal(
        await eventPublished.getByRole("button", { name: "Copy link" }).count(),
        0,
      );
    }
    await eventPublished.getByRole("button", { name: "Close dialog" }).click();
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
  await fillEventTiming(
    "2027-08-01T18:00",
    "2027-08-01T19:00",
    "2027-07-31T18:00",
  );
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
  await open();
  await create.press("Enter");
  await classOption.press("Enter");
  await page.getByRole("heading", { name: "Create a group class" }).waitFor();
  await expectFullScreenEditor();
  const formats = page.getByRole("navigation", { name: "Session format" });
  await expect(formats.getByText("Class", { exact: true })).toHaveAttribute("aria-current", "page");
  await expect(formats.getByRole("link", { name: "Event" })).toHaveAttribute("href", "/coach/events/new?kind=event");
  await expect(formats.getByRole("link", { name: "Appointment" })).toHaveAttribute("href", "/coach/session-types?create=private");
  await page.getByLabel("Session title", { exact: true }).fill("Fixture coach class");
  await timingButton().press("Enter");
  const classTiming = timingDrawer();
  await expect(classTiming.getByRole("combobox", { name: "Schedule", exact: true })).toHaveValue("single");
  await fillEndpoint(classTiming, "Starts at", "2027-08-16T18:00");
  await fillEndpoint(classTiming, "Ends at", "2027-08-16T19:00");
  await classTiming.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(classTiming).toBeHidden();
  await page.getByRole("button", { name: "Save draft", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "Fixture coach class", exact: true }).waitFor();
  await page.getByRole("link", { name: "Edit draft", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "Edit class", exact: true }).waitFor();
  await timingButton().press("Enter");
  await classTiming.getByRole("combobox", { name: "Schedule", exact: true }).selectOption("weekly");
  await classTiming.getByLabel("Mon", { exact: true }).check();
  await classTiming.getByLabel("Repeat until", { exact: true }).fill("2027-08-30");
  await classTiming.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(classTiming).toBeHidden();
  await page.getByRole("button", { name: "Publish", exact: true }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Your class is live!" })).toBeVisible();
  report("Studio Class opens on mobile, saves a single-date class and publishes a recurring class through the existing actions");
  await open("/coach/events/new?kind=event");
  await page.getByRole("heading", { name: "Create an event" }).waitFor();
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
    .fill("Mobile fixture event");
  await fillEventTiming(
    "2027-08-20T19:00",
    "2027-08-20T20:00",
    "2027-08-19T18:00",
  );
  assert.equal(await page.locator('select[name="recurrenceMode"]').count(), 0);
  await timingButton().press("Enter");
  await expect(
    timingDrawer().getByLabel("Starts at date", { exact: true }),
  ).toHaveValue("2027-08-20");
  await expect(timingDrawer().getByLabel("Starts at time", { exact: true })).toHaveValue("19:00");
  const endChoice = timingDrawer().getByLabel("Ends at time", { exact: true });
  await expect(endChoice).toHaveValue("20:00");
  await endChoice.press("Tab");
  await expect(timingDrawer().getByLabel("Coach decision deadline", { exact: true })).toBeFocused();
  await timingDrawer().screenshot({
    path: path.join(output, "create-event-mobile-timing.png"),
  });
  await page.keyboard.press("Escape");
  await expect(timingDrawer()).toBeHidden();
  await pricingButton().press("Enter");
  await expect(
    pricingDrawer().getByRole("radio", { name: /Price on request/ }),
  ).toHaveCount(0);
  await pricingDrawer()
    .getByRole("radio", { name: /^Donation/ })
    .press("Space");
  await pricingDrawer()
    .getByRole("button", { name: "Save", exact: true })
    .press("Enter");
  await expect(pricingButton()).toContainText("Optional donation");
  await pricingButton().press("Enter");
  await pricingDrawer()
    .getByLabel(/^Minimum donation/)
    .fill("12.50");
  await pricingDrawer().screenshot({
    path: path.join(output, "create-event-mobile-pricing.png"),
  });
  await pricingDrawer()
    .getByRole("button", { name: "Save", exact: true })
    .press("Enter");
  await expect(pricingDrawer()).toBeHidden();
  await expect(pricingButton()).toContainText("Donation from €12.50");
  await capacityButton().press("Enter");
  await expect(
    capacityDrawer().getByLabel("Minimum participants", { exact: true }),
  ).toBeVisible();
  await capacityDrawer()
    .getByRole("radio", { name: /^No limit/ })
    .press("Space");
  await expect(
    capacityDrawer().getByLabel("Maximum participants", { exact: true }),
  ).toHaveCount(0);
  await capacityDrawer().screenshot({
    path: path.join(output, "create-event-mobile-capacity.png"),
  });
  await capacityDrawer()
    .getByRole("button", { name: "Save", exact: true })
    .press("Enter");
  await expect(capacityDrawer()).toBeHidden();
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
    .getByRole("heading", { name: "Mobile fixture event" })
    .waitFor();
  await expectDefaultPreview("default-event-cover.webp");
  await expect(mobilePreview).toContainText("No limit · Minimum 2 to confirm");
  await expect(mobilePreview).toContainText("Donation from €12.50");
  assert.equal(
    await page.getByLabel("Session title", { exact: true }).isVisible(),
    false,
  );
  await page.screenshot({
    path: path.join(output, "create-event-mobile-preview.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Edit session", exact: true })
    .press("Enter");
  assert.equal(
    await page.getByLabel("Session title", { exact: true }).inputValue(),
    "Mobile fixture event",
  );
  assert.equal(
    await page.locator('input[name="startsAt"]').inputValue(),
    "2027-08-20T19:00",
  );
  assert.equal(await mobilePreview.isVisible(), false);
  await page.screenshot({
    path: path.join(output, "create-event-mobile-edit.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Publish", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Your event is live!" }),
  ).toContainText("Donation from €12.50");
  await expect(page.getByRole("main")).toContainText("No limit");
  report(
    "optional and minimum donations stay distinct from Free, and an event publishes with no capacity limit",
  );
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
  await expect(appointmentOption).toHaveAttribute(
    "href",
    "/coach/session-types?create=private",
  );
  await expect(classOption).toHaveAttribute("href", "/coach/events/new?kind=class");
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
  await timingButton().press("Enter");
  assert.equal(await page.locator('select[name="recurrenceMode"]').count(), 0);
  await timingDrawer()
    .getByLabel("Coach decision deadline", { exact: true })
    .waitFor();
  await page.keyboard.press("Escape");
  await expect(timingDrawer()).toBeHidden();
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
  await np.waitForURL((url) =>
    /\/coach\/events\/[a-f0-9-]{36}$/.test(url.pathname),
  );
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
  await page.setViewportSize({ width: 375, height: 900 });
  await open("/gym-workspace?view=activities");
  const gymDialog = page.getByRole("dialog", { name: "Your class is live!" });
  await page
    .getByLabel("Class name", { exact: true })
    .fill("Fixture beginner boxing");
  await expand("Date and time");
  await fillStart("2027-08-20T18:15");
  const gymDuration = page.getByLabel("Duration in minutes", { exact: true });
  await expect(gymDuration.locator("option")).toHaveCount(12);
  await expect(gymDuration.locator('option[value="46"]')).toHaveCount(0);
  await gymDuration.selectOption("45");
  await page
    .locator('select[name="instructorId"]')
    .selectOption({ label: "Fixture instructor" });
  await expectDefaultPreview();
  await expect(
    bookingPreview().getByRole("heading", { name: "Fixture beginner boxing" }),
  ).toBeVisible();
  await expect(bookingPreview()).toContainText("12 spots");
  await page.getByLabel("Show on the gym profile").uncheck();
  await page.getByRole("button", { name: "Create class", exact: true }).click();
  await page.getByRole("link", { name: "Edit draft", exact: true }).click();
  await page.waitForURL(/&edit=[0-9a-f-]{36}$/);
  await page
    .getByRole("heading", { name: "Edit Fixture beginner boxing", exact: true })
    .waitFor();
  assert.equal(await gymDialog.count(), 0);
  const draftId = new URL(page.url()).searchParams.get("edit");
  const gymVisibility = page.getByLabel("Show on the gym profile");
  await expect(gymVisibility).not.toBeChecked();
  await gymVisibility.check();
  await expect(page.locator('input[name="published"]')).toHaveValue("true");
  await page
    .getByRole("button", { name: "Save class", exact: true })
    .press("Enter");
  await gymDialog.waitFor();
  await expect(
    gymDialog.locator(".listing-published-cover img"),
  ).toHaveJSProperty("naturalWidth", 768);
  assert.equal(
    await gymDialog
      .getByRole("link", { name: "View listing" })
      .getAttribute("href"),
    `/gyms/67200000-0000-4000-8000-000000000001/classes/${draftId}`,
  );
  await page.keyboard.press("Escape");
  await gymDialog.waitFor({ state: "hidden" });
  await expect(page.locator("#gym-workspace-title")).toBeFocused();
  await page.getByRole("link", { name: "Manage class", exact: true }).click();
  await page
    .getByRole("heading", { name: "Edit Fixture beginner boxing", exact: true })
    .waitFor();
  await page
    .getByLabel("Class name", { exact: true })
    .fill("Fixture updated boxing");
  await page.getByRole("button", { name: "Save class", exact: true }).click();
  await page
    .getByText("Fixture updated boxing", { exact: true })
    .first()
    .waitFor();
  assert.equal(await gymDialog.count(), 0);
  report(
    "gym class draft, first publication with exact listing and keyboard focus, and ordinary edit (real Server Actions with isolated fixture)",
  );
  await open("/gym-workspace?view=appointments&create=1");
  const appointmentName = page.getByRole("textbox", { name: "Name", exact: true });
  await appointmentName.fill("Gym personal training");
  await page
    .getByRole("textbox", { name: "Description", exact: true })
    .fill("One-to-one coaching.");
  await expect(
    page.getByRole("textbox", { name: "Type", exact: true }),
  ).toHaveValue("Personal Training");
  await expect(
    page.getByText("Service provider", { exact: true }).locator(".."),
  ).toContainText("Fixture gym");
  await page.getByRole("button", { name: "Continue to coaches" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Choose coaches" })).toBeFocused();
  await page.getByRole("button", { name: "Continue to preview" }).press("Enter");
  await expect(
    page.getByText("Choose at least one coach offer.", { exact: true }),
  ).toHaveAttribute("role", "alert");
  await page.getByRole("button", { name: "Back", exact: true }).press("Enter");
  await expect(appointmentName).toHaveValue("Gym personal training");
  report(
    "gym appointment details show the active provider and Personal Training and preserve the linked-coach requirement",
  );
  await page.context().addCookies([{
    name: "dev0239-managed-appointment-catalog", value: "1", url: base,
  }]);
  await open("/gym-workspace?view=appointments&create=1");
  await appointmentName.fill("Gym-owned training");
  await expectDefaultPreview("default-appointment-cover.webp");
  await page.getByRole("combobox", { name: "Duration", exact: true }).selectOption("45");
  await page.getByRole("combobox", { name: "Assigned coach", exact: true }).selectOption({ label: "Fixture linked coach" });
  await page.getByRole("spinbutton", { name: "Rate per appointment (€)", exact: true }).fill("62.50");
  await page.getByRole("button", { name: "Availability", exact: true }).press("Enter");
  const gymAvailability = page.getByRole("dialog", { name: "Availability", exact: true });
  const saturday = gymAvailability.getByRole("button", { name: "Add time block for Saturday", exact: true });
  await saturday.press("Enter");
  await gymAvailability.getByRole("combobox", { name: "Saturday window 1 start", exact: true }).selectOption("555");
  await saturday.press("Enter");
  const applyGymAvailability = gymAvailability.getByRole("button", { name: "Apply availability", exact: true });
  await applyGymAvailability.press("Enter");
  await expect(gymAvailability.getByRole("alert")).toContainText("cannot overlap");
  await gymAvailability.getByRole("button", { name: "Remove Saturday window 2", exact: true }).press("Enter");
  await gymAvailability.getByRole("button", { name: "Date overrides", exact: true }).press("Enter");
  await gymAvailability.getByRole("button", { name: "Add date override", exact: true }).press("Enter");
  assert.ok(await gymAvailability.evaluate((element) => element.scrollWidth <= element.clientWidth + 1));
  await applyGymAvailability.press("Enter");
  await expect(gymAvailability).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Publish/ })).toHaveCount(0);
  const managedWritesBefore = photoWrites.length;
  const managedPreview = bookingPreview();
  await managedPreview.getByLabel("Change cover").setInputFiles(photoFixture);
  await managedPreview.getByLabel("Add photos").setInputFiles(photoFixture);
  await expect(managedPreview.locator(".session-creation-preview-photo img")).toHaveAttribute("src", /^blob:/);
  await expect(managedPreview.getByRole("list", { name: "Additional photos" }).getByRole("listitem")).toHaveCount(1);
  assert.equal(photoWrites.length, managedWritesBefore);
  await page.getByRole("button", { name: "Save draft", exact: true }).press("Enter");
  const managedRow = page.getByRole("listitem").filter({ hasText: "Gym-owned training" });
  await expect(managedRow).toContainText("Draft · 45 min · Fixture linked coach");
  await page.setViewportSize({ width: 1440, height: 900 });
  await managedRow.getByRole("link", { name: "Edit appointment", exact: true }).press("Enter");
  await page.waitForURL((url) => url.searchParams.has("edit"));
  const managedId = new URL(page.url()).searchParams.get("edit");
  assert.deepEqual(photoWrites.slice(managedWritesBefore).map((photo) => [photo.path.split("/").at(-1), photo.slot]), [[managedId, 0], [managedId, 1]]);
  await expect(managedPreview.locator(".session-creation-preview-photo img")).toHaveAttribute("src", /\/api\/event-photos\/.*slot=0/);
  await expect(managedPreview.getByRole("list", { name: "Additional photos" }).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("spinbutton", { name: "Rate per appointment (€)", exact: true })).toHaveValue("62.50");
  await page.getByRole("button", { name: "Availability", exact: true }).press("Enter");
  await expect(gymAvailability.getByRole("combobox", { name: "Saturday window 1 start", exact: true })).toHaveValue("555");
  await gymAvailability.getByRole("button", { name: "Date overrides", exact: true }).press("Enter");
  await expect(gymAvailability.getByRole("button", { name: "Restore weekly schedule", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  report("gym-managed draft saves mobile edits and retained rate, coach, duration, schedule and override reopen on desktop");
  await page.setViewportSize({ width: 375, height: 900 });
  await context.clearCookies({ name: "dev0239-publication-gym-class" });
  await open("/gym-workspace?view=activities&kind=event");
  await page
    .getByLabel("Event name", { exact: true })
    .fill("Fixture gym event preview");
  await page.getByLabel("Description", { exact: true }).fill("An outdoor track workout.");
  await expand("Pricing");
  await page.getByRole("button", { name: "Paid", exact: true }).click();
  await page.getByLabel("Price in EUR", { exact: true }).fill("8.50");
  await expand("Capacity");
  await page.getByLabel("Capacity", { exact: true }).fill("24");
  await expectDefaultPreview("default-event-cover.webp");
  await expect(
    bookingPreview().getByRole("heading", {
      name: "Fixture gym event preview",
    }),
  ).toBeVisible();
  await expect(bookingPreview()).toContainText("€8.50 per person");
  await expect(bookingPreview()).toContainText("24 spots");
  await page.screenshot({
    path: path.join(output, "create-gym-event-preview.png"),
    fullPage: true,
  });
  await expand("Date and time");
  await fillStart("2027-08-20T20:15");
  await page.locator('select[name="instructorId"]').selectOption({ label: "Fixture instructor" });
  const writesBefore = photoWrites.length;
  const changeCover = bookingPreview().getByLabel("Change cover", { exact: true });
  const addPhotos = bookingPreview().getByLabel("Add photos", { exact: true });
  await changeCover.focus();
  await page.keyboard.press("Tab");
  await expect(addPhotos).toBeFocused();
  await changeCover.setInputFiles(photoFixture);
  await addPhotos.setInputFiles(photoFixture);
  await expect(bookingPreview().locator(".session-creation-preview-photo img")).toHaveAttribute("src", /^blob:/);
  await expect(photoList.getByRole("listitem")).toHaveCount(1);
  assert.equal(photoWrites.length, writesBefore);
  await page.getByRole("button", { name: "Save draft", exact: true }).press("Enter");
  await page.waitForURL(/&edit=[0-9a-f-]{36}$/);
  const gymPhotoDraftId = new URL(page.url()).searchParams.get("edit");
  assert.deepEqual(photoWrites.slice(writesBefore).map((photo) => [photo.path.split("/").at(-1), photo.slot]), [[gymPhotoDraftId, 0], [gymPhotoDraftId, 1]]);
  await expect(bookingPreview().locator(".session-creation-preview-photo img")).toHaveAttribute("src", /\/api\/event-photos\/.*slot=0/);
  await expect(photoList.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Use default cover", exact: true }).press("Enter");
  await expectDefaultPreview("default-event-cover.webp");
  report("on mobile, the gym event picker is keyboard reachable and stages photos before attaching them to the exact draft");

  await context.clearCookies({ name: "dev0239-publication-gym-class" });
  await open("/gym-workspace?view=activities");
  await page.getByLabel("Class name", { exact: true }).fill("Fixture class with a cover");
  await expand("Date and time");
  await fillStart("2027-08-20T20:15");
  await page.locator('select[name="instructorId"]').selectOption({ label: "Fixture instructor" });
  await changeCover.setInputFiles(photoFixture);
  await expect(bookingPreview().locator(".session-creation-preview-photo img")).toHaveAttribute("src", /^blob:/);
  const gymClassWritesBefore = photoWrites.length;
  await page.getByRole("button", { name: "Create class", exact: true }).press("Enter");
  await expect(gymDialog).toBeVisible();
  const gymListingHref = await gymDialog.getByRole("link", { name: "View listing" }).getAttribute("href");
  const publishedGymId = gymListingHref.split("/").at(-1);
  assert.deepEqual(photoWrites.slice(gymClassWritesBefore).map(({ path, slot }) => [path.split("/").at(-1), slot]), [[publishedGymId, 0]]);
  report("gym class publication attaches the selected cover to the same activity before showing the live confirmation");

  await page.setViewportSize({ width: 1440, height: 1100 });
  await open("/coach/events/new?kind=event");
  await page.getByLabel("Session title", { exact: true }).fill("Event with staged photos");
  await expand("Description");
  await page.getByLabel("Description", { exact: true }).fill("A track event with gallery photos.");
  await fillEventTiming("2027-08-21T18:00", "2027-08-21T19:00", "2027-08-20T18:00");
  await expect(bookingPreview().locator(".session-creation-preview-photo img")).toHaveAttribute("src", /default-event-cover/);
  const coachWritesBefore = photoWrites.length;
  await addPhotos.setInputFiles({
    name: "bad-photo.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Not an image"),
  });
  await expect(bookingPreview().getByRole("status")).toContainText("Choose a different JPEG");
  await addPhotos.setInputFiles(photoFixture);
  await expect(photoList.getByRole("listitem")).toHaveCount(1);
  assert.equal(photoWrites.length, coachWritesBefore);
  rejectNextPhoto = true;
  await page.getByRole("button", { name: "Publish", exact: true }).press("Enter");
  const recover = page.getByRole("link", { name: "Open saved draft", exact: true });
  await expect(recover).toBeVisible();
  const coachDraft = (await recover.getAttribute("href")).split("/").at(-1);
  const byId = JSON.parse(await readFile(env.DEV0239_FIXTURE_STORE, "utf8"));
  assert.equal(byId[coachDraft].status, "draft");
  await page.getByRole("button", { name: "Retry photo save", exact: true }).press("Enter");
  await page.waitForURL(/\?published=1$/);
  const newPhotoWrites = photoWrites.slice(coachWritesBefore);
  assert.deepEqual(newPhotoWrites.map(({ path, slot }) => [path.split("/").at(-1), slot]), [[coachDraft, 1], [coachDraft, 1]]);
  report("a coach event stays private when its upload fails and publishes the same draft after retry");
  report(
    "event and class previews reflect scheduling, pricing and capacity and show the slogan on the default cover",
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
