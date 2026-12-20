import { expect, test } from "@playwright/test";

test("Events and Explore begin with the same compact, banner-free search row", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop");

  for (const width of [320, 393, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const retiredPhotoRequests: string[] = [];
    const trackRequest = (request: { url(): string }) => {
      if (request.url().includes("events-tug-of-war")) {
        retiredPhotoRequests.push(request.url());
      }
    };
    page.on("request", trackRequest);
    try {
      await page.goto("/explore?view=list");
      await expect(
        page.getByRole("heading", { name: "Explore", exact: true }),
      ).toBeVisible();
      const exploreSearch = await page
        .locator(".directory-search-row")
        .boundingBox();

      await page.goto("/events");
      await expect(
        page.getByRole("heading", { name: "Events", exact: true }),
      ).toBeVisible();
      await expect(page.locator('a[href="/sessions/groups"]')).toHaveCount(0);
      const form = page.getByRole("form", { name: "Filter group sessions" });
      await expect(
        form.getByRole("searchbox", { name: "Training place" }),
      ).toBeInViewport();
      await expect(
        form.getByRole("button", { name: "Find sessions" }),
      ).toBeInViewport();
      await expect(page.locator(".marketplace-home-hero")).toHaveCount(0);
      const eventsSearch = await form
        .locator(".directory-search-row")
        .boundingBox();
      expect(eventsSearch?.width).toBeCloseTo(exploreSearch?.width ?? -1, 0);
      expect(eventsSearch?.y).toBeCloseTo(exploreSearch?.y ?? -1, 0);
      expect(retiredPhotoRequests).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    } finally {
      page.off("request", trackRequest);
    }
  }
});

test("Events filters and recovery keep working without JavaScript", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport:
      testInfo.project.name === "mobile"
        ? { width: 320, height: 750 }
        : { width: 1440, height: 1000 },
  });
  try {
    const page = await context.newPage();
    const sessionType = "3a638b75-18fb-49b2-94ce-7eae1e140d28";
    await page.goto(`/events?view=map&sessionType=${sessionType}`);
    const form = page.getByRole("form", { name: "Filter group sessions" });
    await expect(form).toHaveAttribute("action", "/events");
    await expect(page.locator('a[href="/sessions/groups"]')).toHaveCount(0);
    await form.getByLabel("Discipline").selectOption("Boxing");
    await form
      .getByRole("searchbox", { name: "Training place" })
      .fill("Mitte & Wedding");
    await form.getByRole("button", { name: "Find sessions" }).press("Enter");
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/events" &&
        url.searchParams.get("discipline") === "Boxing" &&
        url.searchParams.get("location") === "Mitte & Wedding" &&
        url.searchParams.get("view") === "map" &&
        url.searchParams.get("sessionType") === sessionType,
    );
    await expect(form.getByLabel("Discipline")).toHaveValue("Boxing");
    await expect(
      form.getByRole("searchbox", { name: "Training place" }),
    ).toHaveValue("Mitte & Wedding");
    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(page).toHaveURL(/\/events$/);

    await page.goto("/events?discipline=invalid");
    await expect(
      page.getByRole("heading", {
        name: "These filters or page details are invalid",
      }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Reset search" }).click();
    await expect(page).toHaveURL(/\/events$/);
  } finally {
    await context.close();
  }
});
