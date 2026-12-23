import { expect, test, type Locator, type Page } from "@playwright/test";

async function expectTouchTargets(controls: Locator) {
  const sizes = await controls.evaluateAll((elements) =>
    elements
      .filter((element) => element.checkVisibility())
      .map((element) => {
        // A native checkbox/radio's associated label is also its touch target.
        const target =
          element instanceof HTMLInputElement &&
          (element.type === "checkbox" || element.type === "radio")
            ? (element.labels?.[0] ?? element)
            : element;
        const { width, height } = target.getBoundingClientRect();
        return { name: target.textContent?.trim(), width, height };
      }),
  );
  for (const size of sizes) {
    expect(size.width, size.name).toBeGreaterThanOrEqual(44);
    expect(size.height, size.name).toBeGreaterThanOrEqual(44);
  }
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

test("public landmarks, headings, skip focus and touch controls fit every breakpoint", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const widths =
    testInfo.project.name === "mobile" ? [375, 430] : [768, 1024, 1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 950 });
    for (const route of [
      "/",
      "/explore",
      "/events",
      "/how-it-works",
      "/sign-in",
    ]) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(
        page.getByRole("region", { name: "Demonstration data" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("navigation", { name: "Public navigation" }),
      ).toHaveCount(width <= 880 ? 0 : 1);
      await expect(page.locator(".authenticated-mobile-nav")).toHaveCount(0);
      const levels = await page
        .locator("main :is(h1,h2,h3,h4,h5,h6)")
        .evaluateAll((headings) =>
          headings.map((heading) => Number(heading.tagName.slice(1))),
        );
      for (let index = 1; index < levels.length; index++) {
        expect(levels[index]).toBeLessThanOrEqual(levels[index - 1] + 1);
      }
      await page.keyboard.press("Tab");
      await expect(
        page.getByRole("link", { name: "Skip to content" }),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("main")).toBeFocused();
      const focusPosition = await page.evaluate(() => ({
        mainTop: document.querySelector("main")!.getBoundingClientRect().top,
        headerBottom: document
          .querySelector(".public-header")!
          .getBoundingClientRect().bottom,
      }));
      expect(focusPosition.mainTop).toBeGreaterThanOrEqual(
        focusPosition.headerBottom,
      );
      await expectTouchTargets(
        page.locator(
          ".public-header a, .demo-strip button, .footer-contact, main input, main select, main button, main summary, main .button, .marketplace-discipline-chip, .explore-card-title, main .text-link",
        ),
      );
      await expectNoOverflow(page);
    }
  }
});

test("the public preview dialog traps focus and restores its trigger", async ({
  page,
}) => {
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Fictional profiles" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "A first look at MovX Club.",
  });
  const close = dialog.getByRole("button", { name: "Close dialog" });
  const explore = dialog.getByRole("button", { name: "Let’s explore" });
  await expect(close).toBeFocused();
  await expectTouchTargets(dialog.getByRole("button"));
  await page.keyboard.press("Shift+Tab");
  await expect(explore).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("portraits failing before hydration retain initials and profile navigation", async ({
  page,
}) => {
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "image") return route.abort();
    if (route.request().url().includes("/_next/static/chunks/")) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await route.continue();
  });
  await page.goto("/explore/communities?host=coach", {
    waitUntil: "domcontentloaded",
  });
  const cards = page.locator(".explore-grid article");
  test.skip(
    (await cards.count()) === 0,
    "Portrait failure requires a configured directory; covered by the isolated public fixtures.",
  );
  const avatar = cards.first().locator(".avatar");
  await expect(avatar.locator("img")).toHaveCount(0);
  await expect(avatar).not.toBeEmpty();
  const profile = cards.first().locator(".explore-card-title");
  const destination = await profile.getAttribute("href");
  await profile.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${destination}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});
