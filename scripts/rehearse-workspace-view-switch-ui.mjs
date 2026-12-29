// MOV-215/MOV-216/MOV-484: real workspace navigation with owned loopback fixtures.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
import { createServer } from "node:net";
import { chromium, expect as baseExpect } from "@playwright/test";

const publicMobileOnly = process.argv.includes("--public-mobile");
const communitiesOnly = process.argv.includes("--communities");
const expect = baseExpect.configure({ timeout: 20000 });
const root = process.cwd(),
  port = 3201,
  base = `http://127.0.0.1:${port}`;
const output = path.join(root, "test-results/workspace-view-switch");
const scratch = await mkdtemp(path.join(tmpdir(), "mov215-view-switch-"));
const checks = [],
  errors = [],
  writes = [];
let server,
  browser,
  log = "",
  success = false;
const ownedGymId = "22222222-2222-4222-8222-222222222222";
const instructorGymId = "33333333-3333-4333-8333-333333333333";
const instructorHref = `/gym-workspace/${instructorGymId}/assigned-classes`;
const record = (name) => {
  checks.push(name);
  console.log(`PASS ${name}`);
};
async function put(file, text) {
  const target = path.join(scratch, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, text);
}

async function communitiesChecks(browser) {
  let context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const newPage = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.setDefaultNavigationTimeout(60000);
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  let page = await newPage();
  const cookie = (kind) =>
    context.addCookies([{ name: "mov215-actor", value: kind, url: base }]);
  const open = (href) => page.goto(base + href, { waitUntil: "networkidle" });
  let selector = page.locator(".communities-selector:visible");
  let trigger = selector.locator(".communities-selector-trigger");
  const createCommunity = () =>
    selector.getByRole("link", { name: "Create community", exact: true });
  const ownerHref = `/gym-workspace?view=activities&gymId=${ownedGymId}`;
  let directoryStatus = "ready";
  let directoryReads = 0;
  const choices = [
    {
      kind: "coach",
      id: "11111111-1111-4111-8111-111111111111",
      name: "Switch Coaching",
      role: "owner",
    },
    { kind: "gym", id: ownedGymId, name: "Fixture Gym", role: "owner" },
    {
      kind: "gym",
      id: instructorGymId,
      name: "Fixture Studio",
      role: "instructor",
    },
  ];
  const routeDirectory = async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== "GET") {
      writes.push(url.pathname);
      return route.abort();
    }
    if (url.pathname.startsWith("/api/auth/")) return route.continue();
    if (url.pathname !== "/api/business-workspaces")
      return route.fulfill({ status: 503, json: { status: "unavailable" } });
    directoryReads += 1;
    if (directoryStatus === "unavailable")
      return route.fulfill({ status: 503, json: { status: "unavailable" } });
    const after = url.searchParams.get("after");
    const paginated = directoryStatus === "paginated" && !after;
    if (after) assert.equal(after, ownedGymId);
    return route.fulfill({
      json: {
        status: "ready",
        value: {
          workspaces:
            directoryStatus === "empty"
              ? []
              : after
                ? choices.slice(2)
                : paginated
                  ? choices.slice(0, 2)
                  : choices,
          nextAfter: paginated ? ownedGymId : null,
        },
      },
    });
  };
  await context.route("**/api/**", routeDirectory);
  await cookie("approved");
  await open("/coach");
  await expect(
    page.locator(".authenticated-sidebar").locator(trigger),
  ).toBeVisible();
  await expect(trigger).toHaveAccessibleName(
    "Switch business profile, Switch Coaching",
  );
  const portrait = trigger.locator("img");
  await expect(portrait).toHaveAttribute(
    "src",
    "/images/coaches/daniel-park.webp",
  );
  await expect
    .poll(() => portrait.evaluate((image) => image.naturalWidth))
    .toBeGreaterThan(0);
  const defaultActor = await (
    await context.request.get(base + "/api/auth/actor")
  ).json();
  assert.equal(Object.hasOwn(defaultActor.profile, "coachDisplayName"), false);
  const coachNavigation = page.getByRole("navigation", {
    name: "Main navigation",
    exact: true,
  });
  await expect(
    coachNavigation.getByRole("link", { name: /^Switch to/ }),
  ).toHaveCount(0);
  const accountMenu = page.getByRole("button", {
    name: "Account menu for Switch Fixture",
    exact: true,
  });
  const accountPanel = page.locator(".account-menu-panel");
  await accountMenu.press("Enter");
  await expect(
    accountPanel.getByRole("link", { name: "Studio", exact: true }),
  ).toHaveAttribute("href", "/coach");
  await expect(
    accountPanel.getByRole("link", {
      name: "Switch to personal",
      exact: true,
    }),
  ).toHaveAttribute("href", "/sessions");
  await accountMenu.press("Escape");
  await expect(accountMenu).toHaveAttribute("aria-expanded", "false");
  const coachNavigationPosition = await coachNavigation.boundingBox();
  assert.ok(coachNavigationPosition);
  await page.screenshot({
    path: path.join(output, "1440-communities-coach.png"),
  });
  assert.equal(directoryReads, 0);
  directoryStatus = "unavailable";
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(
    selector
      .getByRole("status")
      .filter({ hasText: "We couldn’t verify your business communities." }),
  ).toBeVisible();
  await expect(createCommunity()).toHaveCount(0);
  directoryStatus = "paginated";
  await selector.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(selector.locator("[aria-current=true]")).toHaveText(
    "Switch CoachingOwner · Current",
  );
  await expect(
    selector.getByRole("link", { name: "Fixture Gym Owner" }),
  ).toHaveAttribute("href", ownerHref);
  await selector
    .getByRole("button", { name: "Load more communities" })
    .press("Enter");
  await expect(
    selector.getByRole("link", { name: "Fixture Studio Instructor" }),
  ).toHaveAttribute("href", instructorHref);
  assert.deepEqual(
    await coachNavigation.boundingBox(),
    coachNavigationPosition,
  );
  await selector.getByRole("link", { name: "Fixture Gym Owner" }).focus();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  directoryStatus = "ready";
  await trigger.press("Enter");
  await expect(
    selector.getByRole("link", { name: "Fixture Studio Instructor" }),
  ).toBeVisible();
  await page.screenshot({
    path: path.join(output, "1440-communities-coach-open.png"),
  });
  const ownerNavigation = page.waitForRequest(
    (request) =>
      request.isNavigationRequest() && request.url() === base + ownerHref,
  );
  await selector
    .getByRole("link", { name: "Fixture Gym Owner" })
    .press("Enter");
  await ownerNavigation;
  await expect(page).toHaveURL(base + ownerHref);
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByRole("heading", { name: "Activities", exact: true }),
  ).toBeVisible();
  const ownerTab = await context.newPage();
  await ownerTab.goto(base + ownerHref);
  await expect(trigger).toHaveAccessibleName(
    "Switch business profile, Fixture Gym",
  );
  await expect(trigger.locator(".avatar")).toHaveText("FG");
  await trigger.click();
  await expect(selector.locator("[aria-current=true]")).toHaveText(
    "Fixture GymOwner · Current",
  );
  await expect(createCommunity()).toHaveCount(0);
  await selector
    .getByRole("link", { name: "Fixture Studio Instructor" })
    .click();
  await expect(page).toHaveURL(base + instructorHref);
  await page.waitForLoadState("networkidle");
  await expect(ownerTab).toHaveURL(base + ownerHref);
  await expect(
    ownerTab.getByRole("heading", { name: "Activities", exact: true }),
  ).toBeVisible();
  await ownerTab.close();
  await expect(
    page.getByRole("heading", { name: "Fixture assigned class" }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Gym workspace", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Team", exact: true }),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole("navigation", { name: "Instructor workspace" })
      .getByRole("link", { name: /^Switch to/ }),
  ).toHaveCount(0);
  await expect(trigger).toHaveAccessibleName(
    "Switch business profile, Fixture Studio",
  );
  await expect(trigger.locator(".avatar")).toHaveText("FS");
  await trigger.click();
  await expect(selector.locator("[aria-current=true]")).toHaveText(
    "Fixture StudioInstructor · Current",
  );
  await expect(createCommunity()).toHaveCount(0);
  await page.screenshot({
    path: path.join(output, "1440-communities-instructor.png"),
  });
  record(
    "desktop business names and portrait or initials, keyboard, stable layout, retry, paging and document navigation through both gym roles",
  );

  await context.close();
  context = await browser.newContext({ viewport: { width: 320, height: 812 } });
  await context.route("**/api/**", routeDirectory);
  await cookie("approved");
  page = await newPage();
  selector = page.locator(".mobile-communities-selector .communities-selector");
  trigger = selector.locator(".communities-selector-trigger");
  await open("/coach");
  await expect(trigger).toBeVisible();
  assert.ok((await trigger.boundingBox()).height >= 44);
  const coachContent = page.getByRole("heading", {
    name: "Coach workspace fixture",
    exact: true,
  });
  await expect(coachContent).toBeVisible();
  const coachContentPosition = await coachContent.boundingBox();
  assert.ok(coachContentPosition);
  await trigger.press("Enter");
  await expect(
    selector.getByRole("link", { name: "Fixture Studio Instructor" }),
  ).toBeVisible();
  assert.deepEqual(await coachContent.boundingBox(), coachContentPosition);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({
    path: path.join(output, "320-communities-coach.png"),
  });
  await cookie("other");
  await page
    .getByRole("button", { name: "Refresh fixture account", exact: true })
    .evaluate((button) => button.click());
  await expect(page.locator("[data-fixture-state]")).toHaveAttribute(
    "data-fixture-state",
    /"slug":"switch-other"/,
  );
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toHaveAccessibleName(
    "Switch business profile, Other Coaching",
  );
  await expect(selector.getByText("Fixture Studio")).toHaveCount(0);
  directoryStatus = "empty";
  await trigger.press("Enter");
  await expect(
    selector
      .getByRole("status")
      .filter({ hasText: "No business communities available." }),
  ).toBeVisible();
  await expect(createCommunity()).toHaveCount(0);
  for (const path of [
    "/create-community/setup",
    "/create-community/setup/11111111-1111-4111-8111-111111111111",
    "/api/business-workspaces/setups",
  ]) {
    const response = await context.request.get(base + path, {
      maxRedirects: 0,
    });
    assert.equal(response.status(), 404, path);
  }
  record("removed draft setup pages, redirects and API return 404");
  await open("/create-community");
  await expect(
    page.getByRole("link", { name: /^Coach Publish/ }),
  ).toHaveAttribute("href", "/create-community/coach");
  await expect(
    page.getByRole("link", { name: /^Gym or studio Publish/ }),
  ).toHaveAttribute("href", "/create-community/gym");
  await page.setViewportSize({ width: 320, height: 900 });
  selector = page.locator(".mobile-communities-selector .communities-selector");
  trigger = selector.locator(".communities-selector-trigger");
  await open("/coach");
  await page
    .getByRole("link", { name: "Switch to personal", exact: true })
    .click();
  await expect(page).toHaveURL(base + "/sessions");
  await expect(selector).toHaveCount(0);
  const mobileNavigation = page.getByRole("navigation", {
    name: "Mobile navigation",
  });
  await expect(
    mobileNavigation.getByRole("link", {
      name: "Switch to business",
      exact: true,
    }),
  ).toHaveAttribute("href", "/coach");
  await expect(
    mobileNavigation.getByRole("link", { name: "My bookings", exact: true }),
  ).toHaveAttribute("href", "/sessions");
  await expect(
    mobileNavigation.getByRole("link", { name: "Communities", exact: true }),
  ).toHaveAttribute("href", "/my-communities");
  const personalAccountMenu = page.getByRole("button", {
    name: "Account menu for Switch Fixture",
    exact: true,
  });
  await personalAccountMenu.press("Enter");
  await expect(
    page.locator(".account-menu-panel").getByRole("link", {
      name: "My MovX",
      exact: true,
    }),
  ).toHaveAttribute("href", "/sessions");
  await personalAccountMenu.press("Escape");
  record(
    "320px picker and stable layout, account-change isolation, public business applications and separate Personal navigation",
  );

  await cookie("no-classes");
  await open(instructorHref);
  await expect(
    page.getByText("You have no upcoming assigned classes at this gym."),
  ).toBeVisible();
  await cookie("not-applied");
  await open(instructorHref);
  const instructorAccountMenu = page.getByRole("button", {
    name: "Account menu for Switch Fixture",
    exact: true,
  });
  await instructorAccountMenu.press("Enter");
  await expect(
    page.locator(".account-menu-panel").getByRole("link", {
      name: "My MovX",
      exact: true,
    }),
  ).toHaveAttribute("href", "/sessions");
  await cookie("revoked");
  await open(instructorHref);
  await expect(
    page.getByText("Your account doesn’t have instructor access to this gym."),
  ).toBeVisible();
  await expect(selector).toHaveCount(0);
  await expect(page.getByText("Fixture assigned class")).toHaveCount(0);
  await cookie("unavailable");
  await open(instructorHref);
  await expect(
    page.getByText("We couldn’t verify your access to this workspace."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Try again", exact: true }),
  ).toHaveAttribute("href", instructorHref);
  await expect(selector).toHaveCount(0);
  await cookie("signed-out");
  await open(instructorHref);
  await expect(
    page.locator(".protected-access-state").getByRole("link", {
      name: "Sign in",
      exact: true,
    }),
  ).toHaveAttribute(
    "href",
    `/sign-in?returnTo=${encodeURIComponent(instructorHref)}`,
  );
  await cookie("approved");
  await open(`/gym-workspace?view=activities&gymId=${instructorGymId}`);
  await expect(
    page.getByRole("heading", { name: "Activities", exact: true }),
  ).toHaveCount(0);
  await expect(selector).toHaveCount(0);
  record(
    "instructor account return, empty, revoked and signed-out states and mismatched owner route",
  );
  await cookie("first-site");
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await open("/coach");
    selector = page.locator(
      width > 760
        ? ".authenticated-sidebar .communities-selector"
        : ".mobile-communities-selector .communities-selector",
    );
    trigger = selector.locator(".communities-selector-trigger");
    await trigger.press("Enter");
    await expect(createCommunity()).toHaveAttribute(
      "href",
      "/profile/coach?setup=import",
    );
    await createCommunity().press("Enter");
    await expect(page).toHaveURL(base + "/profile/coach?setup=import");
  }
  await context.close();
  record(
    "approved coach without a saved site enters the first booking-site wizard from the desktop and mobile picker",
  );
}

async function publicMobileChecks(browser) {
  const context = await browser.newContext();
  await context.route("**/api/**", async (route) => {
    if (route.request().method() !== "GET") {
      writes.push(route.request().url());
      return route.abort();
    }
    if (new URL(route.request().url()).pathname.startsWith("/api/auth/"))
      return route.continue();
    return route.fulfill({ status: 503, json: { status: "unavailable" } });
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(60000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /hydration|server rendered.*match/i.test(message.text())
    )
      errors.push(message.text());
  });
  const cookie = (kind) =>
    context.addCookies([{ name: "mov215-actor", value: kind, url: base }]);
  const open = (href) => page.goto(base + href, { waitUntil: "networkidle" });
  const nav = () =>
    page.getByRole("navigation", { name: "Mobile navigation", exact: true });
  const refresh = () =>
    page
      .getByRole("button", { name: "Refresh fixture account", exact: true })
      .click();
  const allRoutes = [
    "/",
    "/explore",
    "/events",
    "/events/fixture",
    "/gyms/berlin-boxing-2",
    "/coaches/fixture",
    "/@fixture_coach",
    "/how-it-works",
    "/privacy",
  ];
  await cookie("approved");
  for (const width of [1440, 768, 760, 430, 375, 320]) {
    await page.setViewportSize({ width, height: 812 });
    const routes =
      width === 320
        ? allRoutes
        : width === 375
          ? ["/", "/explore", "/@fixture_coach"]
          : ["/", "/explore"];
    for (const href of routes) {
      await open(href);
      if (href === "/events") await expect(page).toHaveURL(base + "/explore");
      await expect(page.locator(".sidebar")).toHaveCount(0);
      if (width > 760) {
        await expect(nav()).toHaveCount(0);
        await expect(page.locator(".mobile-nav")).toBeHidden();
        continue;
      }
      await expect(nav()).toBeVisible();
      await expect(
        nav().getByRole("link", { name: "My bookings", exact: true }),
      ).toHaveAttribute("href", "/sessions");
      await expect(nav().getByRole("link").last()).toHaveText(
        "Switch to business",
      );
      await expect(nav().locator('[aria-current="page"]')).toHaveCount(0);
      await expect(
        nav().getByRole("link", { name: "Communities", exact: true }),
      ).toBeVisible();
      assert.equal(
        await nav().evaluate((el) => getComputedStyle(el).position),
        "fixed",
      );
      for (const link of await nav().getByRole("link").all())
        assert.ok((await link.boundingBox()).height >= 44);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${width} ${href} overflow`,
      );
      await page.evaluate(() =>
        scrollTo(0, document.documentElement.scrollHeight),
      );
      const bar = await nav().boundingBox(),
        footer = await page.locator(".footer-demo-info").boundingBox(),
        action = await page
          .getByRole("button", { name: "End of content action", exact: true })
          .boundingBox();
      assert.ok(
        footer && footer.y + footer.height < bar.y,
        `${width} ${href} footer clearance`,
      );
      assert.ok(
        action && action.y + action.height < bar.y,
        `${width} ${href} action clearance`,
      );
      await expect(nav()).toBeVisible();
      if (href === "/")
        await page.screenshot({
          path: path.join(output, `${width}-public-bottom-athlete.png`),
        });
    }
    record(
      `${width}px public browsing header/no sidebar, signed-in bottom bar policy, workspace links, 44px/no overflow/footer clearance`,
    );
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await open("/sessions/groups");
  await page.getByRole("link", { name: "MovX Club home", exact: true }).click();
  await expect(page).toHaveURL(base + "/");
  await nav().getByRole("link", { name: "My bookings", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(base + "/sessions");
  await open("/coach");
  await expect(
    nav().getByRole("link", { name: "Home", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "MovX Club home", exact: true }).click();
  await expect(page).toHaveURL(base + "/");
  await expect(
    nav().getByRole("link", { name: "Calendar", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    nav().getByRole("link", { name: "Calendar", exact: true }),
  ).toBeVisible();
  const publicHeader = page.locator(".public-header");
  const workspaceShortcut = publicHeader.locator(
    "a[href='/coach']:not(.account-menu-panel a)",
  );
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 812 });
    for (const href of ["/", "/explore", "/sign-in"]) {
      await open(href);
      await expect(workspaceShortcut).toHaveCount(0);
      await expect(publicHeader.locator("a[href='/messages']")).toBeVisible();
      const menu = publicHeader.getByRole("button", {
        name: "Account menu for Switch Fixture",
        exact: true,
      });
      await menu.press("Enter");
      const studio = publicHeader.getByRole("link", {
        name: "Studio",
        exact: true,
      });
      await expect(studio).toBeVisible();
      await expect(studio).toHaveAttribute("href", "/coach");
      await menu.press("Escape");
    }
  }
  record(
    "Home, Explore and Sign in omit the standalone coach shortcut and provide keyboard access to Studio at 1440 and 375px",
  );
  await open("/explore");
  await expect(
    nav().getByRole("link", { name: "Calendar", exact: true }),
  ).toHaveAttribute("href", "/coach?view=schedule");
  await expect(nav().getByRole("link").last()).toHaveText("Switch to personal");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({
    path: path.join(output, "375-public-bottom-coach.png"),
  });
  await page.setViewportSize({ width: 320, height: 812 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "320px public coach-mode header and bottom navigation fit",
  );
  await page.screenshot({
    path: path.join(output, "320-public-bottom-coach.png"),
  });
  await nav().getByRole("link").last().focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(base + "/sessions");
  record(
    "public mobile workspace handoff, keyboard links,375/320px coach preference/reload and separated view switch",
  );
  for (const status of [
    "not-applied",
    "pending",
    "rejected",
    "demo",
    "suspended",
  ]) {
    await cookie(status);
    await open("/");
    await expect(nav()).toBeVisible();
    await expect(
      nav().getByRole("link", { name: "My bookings", exact: true }),
    ).toBeVisible();
    await expect(nav().getByRole("link", { name: /^Switch to/ })).toHaveCount(
      ["demo", "suspended"].includes(status) ? 1 : 0,
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  for (const status of ["preview", "signed-out", "unavailable", "forbidden"]) {
    await cookie(status);
    await open("/");
    await expect(page.locator(".mobile-nav")).toHaveCount(0);
  }
  record(
    "mobile website eligibility retains athlete capability and hides the bar for guests/unavailable actors",
  );
  await cookie("session-unavailable");
  const signIn = page
    .locator(".public-header")
    .getByRole("link", { name: "Sign in", exact: true });
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await open("/");
    await expect(signIn).toBeVisible();
    await expect(signIn).toHaveAttribute("href", "/sign-in");
    await signIn.press("Enter");
    await expect(page).toHaveURL(base + "/sign-in");
    await expect(signIn).toHaveAttribute("aria-current", "page");
    await expect(workspaceShortcut).toHaveCount(0);
  }
  record(
    "unavailable session shows Sign in and preserves keyboard navigation at 1440 and 375px",
  );
  await page.setViewportSize({ width: 320, height: 812 });
  await cookie("approved");
  for (const route of [
    "/sign-in",
    "/register",
    "/check-email",
    "/forgot-password",
    "/reset-password",
    "/complete-profile",
    "/profile",
    "/profile/coach",
    "/account",
    "/messages",
  ]) {
    await open(route);
    await expect(page.locator(".mobile-nav")).toHaveCount(0);
  }
  record(
    "mobile Auth/enrollment/recovery and independent Profile/Account/Messages keep their existing framing",
  );
  for (const kind of ["other", "dataset"]) {
    await cookie("approved");
    await open("/coach");
    await open("/");
    await expect(
      nav().getByRole("link", { name: "Calendar", exact: true }),
    ).toBeVisible();
    await cookie(kind);
    await refresh();
    await expect(page.locator("[data-fixture-state]")).toHaveAttribute(
      "data-fixture-state",
      new RegExp(
        kind === "other"
          ? '"slug":"switch-other"'
          : '"slug":"switch-other-run"',
      ),
    );
    await expect(
      nav().getByRole("link", { name: "My bookings", exact: true }),
    ).toBeVisible();
    await expect(
      nav().getByRole("link", { name: "Calendar", exact: true }),
    ).toHaveCount(0);
  }
  await cookie("unavailable");
  await refresh();
  await expect(page.locator(".mobile-nav")).toHaveCount(0);
  await cookie("approved");
  await refresh();
  await expect(nav()).toBeVisible();
  await cookie("signed-out");
  await refresh();
  await expect(page.locator(".mobile-nav")).toHaveCount(0);
  record(
    "public mobile account/dataset preference isolation, verification and sign-out clear former navigation",
  );
  await context.close();
}
try {
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", () => probe.close(resolve));
  });
  await mkdir(output, { recursive: true });
  await writeFile(
    path.join(output, "recovery.json"),
    JSON.stringify({ scratch, port, owned: true }),
  );
  for (const item of [
    "src",
    "public",
    "package.json",
    "tsconfig.json",
    "postcss.config.mjs",
    "next.config.ts",
  ])
    await cp(path.join(root, item), path.join(scratch, item), {
      recursive: true,
    });
  await symlink(
    path.join(root, "node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  await put(
    "src/tests-fixtures/workspace-switch-auth.ts",
    `
    import{cookies}from"next/headers";
    export async function initialAuthorizationState(includeCoachDisplayName = true){const jar=await cookies(),kind=jar.get("mov215-actor")?.value??"approved";
      if(kind==="session-unavailable")return{session:{status:"unavailable" as const},actor:{status:"unavailable" as const}};
      const subject=kind==="other"?"22222222-2222-4222-8222-222222222222":"11111111-1111-4111-8111-111111111111";
      const session=kind==="signed-out"?{status:"signed-out" as const}:kind==="preview"?{status:"disabled" as const}:{status:"signed-in" as const,subject,email:"fixture@example.invalid",expiresAt:null};
      if(["signed-out","preview","unavailable","forbidden"].includes(kind))return{session,actor:{status:kind}};
      const coachAccessStatus = ["demo","suspended","not-applied","pending","rejected"].includes(kind) ? kind : "approved";
      const canShowCoach = kind !== "first-site" && (coachAccessStatus === "approved" || coachAccessStatus === "demo");
      const coachName = kind === "other" ? "Other Coaching" : "Switch Coaching";
      return{session,actor:{status:"authorized" as const,profile:{slug:kind==="other"?"switch-other":"switch-coach",displayName:"Switch Fixture",avatarUrl:null,coachPortraitUrl:canShowCoach && kind !== "other" ? "/images/coaches/daniel-park.webp" : null,...(canShowCoach && includeCoachDisplayName ? {coachDisplayName:coachName} : {})},demoRun:{slug:kind==="dataset"?"switch-other-run":"switch-run",name:"Owned switch fixture"},role:"member" as const,coachAccessStatus}};
    }
    export async function currentActorSnapshot(includeCoachDisplayName = false){return(await initialAuthorizationState(includeCoachDisplayName)).actor;}
  `,
  );
  const layout = await readFile(path.join(root, "src/app/layout.tsx"), "utf8");
  await put(
    "src/app/layout.tsx",
    layout.replace(
      'from "@/server/authorization/service"',
      'from "@/tests-fixtures/workspace-switch-auth"',
    ),
  );
  await put(
    "src/app/api/auth/actor/route.ts",
    (
      await readFile(path.join(root, "src/app/api/auth/actor/route.ts"), "utf8")
    ).replace(
      'from "@/server/authorization/service"',
      'from "@/tests-fixtures/workspace-switch-auth"',
    ),
  );
  await put(
    "src/app/api/auth/session/route.ts",
    `import{initialAuthorizationState}from"@/tests-fixtures/workspace-switch-auth";export async function GET(){return Response.json((await initialAuthorizationState()).session,{headers:{"Cache-Control":"private, no-store"}})}`,
  );
  if (!publicMobileOnly) {
    await put(
      "src/tests-fixtures/business-workspace-service.ts",
      `
      import { cookies } from "next/headers";
      import { initialAuthorizationState } from "./workspace-switch-auth";
      async function workspaceActor() {
        const { session, actor } = await initialAuthorizationState();
        if (session.status !== "signed-in" || actor.status !== "authorized")
          return { status: actor.status };
        return {
          status: "authorized",
          actor: { authUserId: session.subject },
          actorIdentity: [actor.profile.slug, actor.demoRun.slug, actor.role].join(":"),
        };
      }
      export async function currentGymWorkspace() {
        const result = await workspaceActor();
        if (result.status !== "authorized") return result;
        return { ...result, value: {
          actorIdentity: result.actorIdentity,
          scope: "fixture",
          roster: null,
          workspace: {
            id: "${ownedGymId}", name: "Fixture Gym", published: false,
            team: [], classes: [], appointments: [], eligibleOffers: [],
          },
        }};
      }
      export async function gymClassBooking() {
        throw new Error("The workspace fixture has no published gym classes.");
      }
      export async function assignedGymWorkspace(gymId: string) {
        const result = await workspaceActor();
        if (result.status !== "authorized") return result;
        const fixtureMode = (await cookies()).get("mov215-actor")?.value;
        if (gymId !== "${instructorGymId}" || fixtureMode === "revoked")
          return { ...result, value: null };
        return { ...result, value: {
          actorIdentity: result.actorIdentity,
          schedule: {
            workspace: { id: gymId, name: "Fixture Studio" },
            classes: fixtureMode === "no-classes" ? [] : [{
              id: "${instructorGymId}", name: "Fixture assigned class",
              startsAt: "2027-01-04T10:00:00.000Z",
              durationMinutes: 45, status: "unpublished",
            }],
          },
        }};
      }
      `,
    );
    for (const [file, service] of [
      ["src/app/gym-workspace/page.tsx", "gym-workspace-service"],
      [
        "src/app/gym-workspace/[gymId]/assigned-classes/page.tsx",
        "business-workspace-service",
      ],
    ]) {
      const source = await readFile(path.join(root, file), "utf8");
      await put(
        file,
        source.replace(
          `from "@/server/communities/${service}"`,
          'from "@/tests-fixtures/business-workspace-service"',
        ),
      );
    }
  }
  await cp(
    path.join(root, "tests/fixtures/workspace-view-switch-ui.tsx"),
    path.join(scratch, "src/tests-fixtures/workspace-switch-page.tsx"),
  );
  for (const route of [
    "coach",
    "coach/athletes",
    "sessions",
    "sessions/groups",
    "my-communities",
    "explore",
    "profile",
    "profile/coach",
    "account",
    "settings",
    "messages",
    "",
    "events/fixture",
    "gyms/berlin-boxing-2",
    "coaches/fixture",
    "[handle]",
    "how-it-works",
    "privacy",
    "sign-in",
    "register",
    "check-email",
    "forgot-password",
    "reset-password",
    "complete-profile",
  ])
    await put(
      `src/app/${route}/page.tsx`,
      (route === "messages"
        ? 'import "@/features/messages/messages.css";\n'
        : "") +
        'export {default} from "@/tests-fixtures/workspace-switch-page";',
    );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/SUPABASE|DATABASE|MOVX|AUTH|NEXT_PUBLIC|MUX|RESEND|SMTP|CRON_SECRET|NOTIFICATION/.test(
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
      String(port),
    ],
    {
      cwd: scratch,
      env: { ...env, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (chunk) => {
      log += chunk;
    });
  const deadline = Date.now() + 60000;
  while (
    !log.includes("Ready") &&
    Date.now() < deadline &&
    server.exitCode === null
  )
    await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(log.includes("Ready"), "Owned server did not start");
  const sessionFixture = await fetch(`${base}/api/auth/session`, {
    signal: AbortSignal.timeout(60000),
  });
  assert.ok(sessionFixture.ok, "Owned session fixture did not respond");
  await sessionFixture.json();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  if (!publicMobileOnly) await communitiesChecks(browser);
  const context = await browser.newContext();
  await context.route("**/api/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (req.method() !== "GET") {
      writes.push(url.pathname);
      return route.abort();
    }
    if (url.pathname.startsWith("/api/auth/")) return route.continue();
    return route.fulfill({ status: 503, json: { status: "unavailable" } });
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(60000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /hydration|server rendered.*match/i.test(message.text())
    )
      errors.push(message.text());
  });
  const cookie = (kind) =>
    context.addCookies([{ name: "mov215-actor", value: kind, url: base }]);
  const open = (href) => page.goto(base + href, { waitUntil: "networkidle" });
  const refresh = () =>
    page
      .getByRole("button", { name: "Refresh fixture account", exact: true })
      .click();
  const accountMenu = page.getByRole("button", {
    name: "Account menu for Switch Fixture",
    exact: true,
  });
  const accountPanel = page.locator(".account-menu-panel");
  const openAccountMenu = async () => {
    await accountMenu.press("Enter");
    await expect(accountMenu).toHaveAttribute("aria-expanded", "true");
  };
  const accountSwitch = (label) =>
    accountPanel.getByRole("link", { name: `Switch to ${label}`, exact: true });
  if (!publicMobileOnly && !communitiesOnly) {
    for (const width of [1440, 768, 760, 430, 375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      await cookie("approved");
      await open("/my-communities");
      const desktop = width > 760;
      const nav = page.getByRole("navigation", {
        name: desktop ? "Main navigation" : "Mobile navigation",
        exact: true,
      });
      const expectSelectedWorkspace = async (target) => {
        if (desktop) {
          await expect(
            page.locator(".authenticated-sidebar-heading > span"),
          ).toHaveText(
            target === "business" ? "Personal workspace" : "Business workspace",
          );
          await expect(
            nav.getByRole("link", { name: /^Switch to/ }),
          ).toHaveCount(0);
        } else {
          await expect(nav.getByRole("link").last()).toHaveText(
            `Switch to ${target}`,
          );
        }
      };
      for (const [label, href] of [
        ["business", "/coach"],
        ["personal", "/sessions"],
      ]) {
        await expectSelectedWorkspace(label);
        if (desktop) await openAccountMenu();
        const link = desktop
          ? accountSwitch(label)
          : nav.getByRole("link", { name: `Switch to ${label}`, exact: true });
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute("href", href);
        assert.equal(await link.getAttribute("aria-current"), null);
        await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
        if (!desktop) {
          const box = await link.boundingBox();
          assert.ok(
            box && box.height >= 44,
            `${width}px ${label} switch target measures ${box?.height ?? 0}px`,
          );
          if (label === "personal") {
            const quickLinks = nav.locator(".coach-workspace-quick-links");
            await expect(quickLinks).toHaveCSS("border-top-width", "1px");
            await expect(
              quickLinks.getByRole("link", {
                name: "Get started",
                exact: true,
              }),
            ).toBeVisible();
          } else {
            const line = await nav.getByRole("separator").boundingBox();
            assert.ok(
              line && line.width > 100 && line.height <= 2 && line.y < box.y,
            );
          }
        }
        await link.focus();
        await expect(link).toBeFocused();
        if (!desktop)
          assert.ok(
            await link.evaluate(
              (el) =>
                el.matches(":focus-visible") &&
                getComputedStyle(el).outlineStyle !== "none",
            ),
          );
        await page.screenshot({
          path: path.join(output, `${width}-switch-${label}.png`),
        });
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(base + href);
      }
      await page.reload();
      await expectSelectedWorkspace("business");
      await page.goBack();
      await expectSelectedWorkspace("personal");
      await page.goForward();
      await expectSelectedWorkspace("business");
      await page
        .getByRole("button", { name: "Show content failure", exact: true })
        .click();
      await expect(
        page.getByRole("heading", {
          name: "We couldn’t verify access right now.",
          exact: true,
        }),
      ).toBeVisible();
      await expect(nav.getByRole("link").last()).toBeVisible();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (!desktop) {
        assert.equal(
          await nav.evaluate((el) => getComputedStyle(el).position),
          "fixed",
        );
        const navBox = await nav.boundingBox();
        assert.ok(
          await page
            .locator(".availability-savebar")
            .evaluate(
              (el, height) =>
                parseFloat(getComputedStyle(el).bottom) >= height + 8,
              navBox.height,
            ),
        );
        await page.evaluate(() =>
          scrollTo(0, document.documentElement.scrollHeight),
        );
        const footer = await page
          .locator("footer .footer-contact")
          .first()
          .boundingBox();
        assert.ok(
          footer && footer.y + footer.height < navBox.y,
          "Footer remains above mobile nav",
        );
        await expect(nav.getByRole("link").last()).toBeVisible();
      }
      record(
        `${width}px ${desktop ? "sidebar destinations and account-menu switch" : "bottom switch, separator and 44px target"}, keyboard round trip, history, reload and layout`,
      );
    }
    await page.setViewportSize({ width: 1440, height: 400 });
    await open("/coach");
    const desktop = page.getByRole("navigation", {
      name: "Main navigation",
      exact: true,
    });
    await desktop.getByRole("link").last().focus();
    const shortBox = await desktop.getByRole("link").last().boundingBox();
    assert.ok(shortBox.y >= 0 && shortBox.y + shortBox.height <= 400);
    record(
      "short desktop sidebar scrolls the final keyboard control into view",
    );
    for (const status of [
      "not-applied",
      "pending",
      "rejected",
      "preview",
      "signed-out",
      "unavailable",
      "forbidden",
      "demo",
      "suspended",
    ]) {
      await cookie(status);
      await open("/my-communities");
      const nav = page.getByRole("navigation", {
        name: "Main navigation",
        exact: true,
      });
      await expect(nav.getByRole("link", { name: /^Switch to/ })).toHaveCount(
        0,
      );
      if (["not-applied", "pending", "rejected"].includes(status)) {
        await openAccountMenu();
        await expect(accountSwitch("business")).toHaveCount(0);
      }
      if (["demo", "suspended"].includes(status)) {
        await openAccountMenu();
        await accountSwitch("business").press("Enter");
        await expect(page).toHaveURL(base + "/coach");
      }
    }
    record(
      "ordinary/applicant/unauthorized/unavailable states omit the switch; demo/suspended retain existing destinations",
    );
    await cookie("approved");
    await open("/coach");
    await page.goto(base + "/explore");
    await expect(
      page.getByRole("navigation", { name: "Main navigation", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("navigation", { name: "Mobile navigation", exact: true }),
    ).toHaveCount(0);
    for (const kind of ["other", "dataset"]) {
      await cookie("approved");
      await open("/coach");
      await open("/explore");
      await cookie(kind);
      await refresh();
      await expect(page.locator("[data-fixture-state]")).toHaveAttribute(
        "data-fixture-state",
        new RegExp(
          kind === "other"
            ? '"slug":"switch-other"'
            : '"slug":"switch-other-run"',
        ),
      );
      await page.waitForLoadState("networkidle");
      await openAccountMenu();
      await expect(
        page.locator(".account-menu-panel").getByRole("link", {
          name: "Switch to business",
          exact: true,
        }),
      ).toBeVisible();
    }
    await cookie("approved");
    await open("/my-communities");
    await cookie("unavailable");
    await refresh();
    await expect(accountMenu).toHaveCount(0);
    await cookie("approved");
    await refresh();
    await openAccountMenu();
    await expect(accountSwitch("business")).toBeVisible();
    await cookie("signed-out");
    await refresh();
    await expect(accountMenu).toHaveCount(0);
    record(
      "account/dataset preference isolation and live verification/sign-out remove stale switching controls",
    );
    await cookie("approved");
    for (const route of ["/profile", "/account", "/messages"]) {
      await open(route);
      await expect(page.locator(".workspace-view-switch")).toHaveCount(0);
      await expect(
        page.getByRole("button", {
          name: "Account menu for Switch Fixture",
          exact: true,
        }),
      ).toBeVisible();
    }
    for (const [width, name] of [
      [375, "Mobile navigation"],
      [1440, "Main navigation"],
    ]) {
      await page.setViewportSize({ width, height: 812 });
      await open("/settings");
      await expect(
        page
          .getByRole("navigation", { name, exact: true })
          .getByRole("link", { name: "Settings", exact: true }),
      ).toHaveAttribute("aria-current", "page");
    }
    await open("/profile");
    await page
      .getByRole("button", {
        name: "Account menu for Switch Fixture",
        exact: true,
      })
      .click();
    await page
      .locator(".account-menu-panel")
      .getByRole("link", { name: "Switch to business", exact: true })
      .click();
    await expect(page).toHaveURL(base + "/profile/coach");
    record(
      "personal Settings retains workspace navigation; Profile, Account settings and Messages keep their independent framing",
    );
    await context.addInitScript(() =>
      Object.defineProperty(window, "sessionStorage", {
        get() {
          throw new Error("Fixture storage unavailable");
        },
      }),
    );
    await open("/my-communities");
    await openAccountMenu();
    await accountSwitch("business").press("Enter");
    await expect(page).toHaveURL(base + "/coach");
    await openAccountMenu();
    await accountSwitch("personal").press("Enter");
    await expect(page).toHaveURL(base + "/sessions");
    record("explicit switching works when session storage is unavailable");
  }
  await context.close();
  if (!communitiesOnly) await publicMobileChecks(browser);
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  success = true;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    const closed = new Promise((resolve) => server.once("exit", resolve));
    server.kill("SIGTERM");
    await closed;
  }
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, "server.log"), log);
  await rm(scratch, { recursive: true, force: true });
  await writeFile(
    path.join(output, "results.json"),
    JSON.stringify(
      {
        success,
        checks,
        errors,
        writes,
        ownedCheckoutRemoved: true,
        noRealAuthSqlOrEmail: true,
      },
      null,
      2,
    ),
  );
}
