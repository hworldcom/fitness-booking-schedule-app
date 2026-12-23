import { expect, test } from "@playwright/test";

const sessionType = "3a638b75-18fb-49b2-94ce-7eae1e140d28";

test("legacy coach bookmarks open Communities without favorites controls", async ({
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
    for (const path of ["/explore?view=list", "/explore?saved=1&view=list"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/explore\/communities\?host=coach$/);
      await expect(
        page.getByRole("heading", { name: "Explore Communities" }),
      ).toHaveCount(1);
      await expect(
        page.getByRole("button", { name: /favorite|saved coaches/i }),
      ).toHaveCount(0);
    }

    await page.goto(
      "/explore?q=boxing&location=Berlin&discipline=bjj&discipline=fitness&view=map&saved=1",
    );
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/explore/communities" &&
        url.searchParams.get("query") === "boxing" &&
        url.searchParams.get("area") === "Berlin" &&
        url.searchParams.get("layout") === "map" &&
        url.searchParams.getAll("category").join(",") ===
          "Brazilian Jiu-Jitsu,Fitness" &&
        !url.searchParams.has("saved"),
    );
    await page.getByRole("link", { name: "Back to cards" }).press("Enter");
    const search = page.getByRole("searchbox", { name: "Search communities" });
    await search.fill("footwork");
    await search.press("Enter");
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/explore/communities" &&
        url.searchParams.get("query") === "footwork" &&
        url.searchParams.get("host") === "coach" &&
        url.searchParams.getAll("category").length === 2,
    );
  } finally {
    await context.close();
  }
});

test("the old Events directory opens the compact Explore page", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop");
  const retiredPhotoRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("events-tug-of-war"))
      retiredPhotoRequests.push(request.url());
  });

  for (const width of [320, 393, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/events");
    await expect(page).toHaveURL(/\/explore$/);
    await expect(
      page.getByRole("heading", { name: "Explore Classes & events" }),
    ).toBeVisible();
    await expect(
      page.getByRole("searchbox", { name: "Search classes and events" }),
    ).toBeInViewport();
    await expect(page.locator(".events-discovery-page")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }

  expect(retiredPhotoRequests).toEqual([]);
});

test("old event bookmarks, type filters and native search work without JavaScript", async ({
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
    await page.goto(
      `/events?view=map&sessionType=${sessionType}&discipline=Boxing&location=Mitte+%26+Wedding&afterAt=stale&afterId=stale`,
    );
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/explore" &&
        url.searchParams.get("category") === "Boxing" &&
        url.searchParams.get("area") === "Mitte & Wedding" &&
        url.searchParams.get("layout") === "map" &&
        url.searchParams.get("sessionType") === sessionType &&
        !url.searchParams.has("afterAt"),
    );
    await page.getByRole("link", { name: "Back to cards" }).press("Enter");
    const form = page.getByRole("form", { name: "Search Explore" });
    await expect(form).toHaveAttribute("action", "/explore");
    await form.getByRole("searchbox").fill("Footwork");
    await form.getByRole("searchbox").press("Enter");
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/explore" &&
        url.searchParams.get("query") === "Footwork" &&
        url.searchParams.get("sessionType") === sessionType,
    );
    await page
      .getByRole("link", { name: "Show all class types" })
      .press("Enter");
    await expect(page).toHaveURL(
      (url) =>
        !url.searchParams.has("sessionType") &&
        url.searchParams.getAll("format").join(",") === "group,event",
    );

    await page.goto("/events?discipline=invalid");
    await expect(page).toHaveURL(/\/explore$/);
    await expect(
      page.getByRole("form", { name: "Search Explore" }),
    ).toBeVisible();

    const eventPath = "/events/group-3a638b7518fb49b294ce7eae1e140d28";
    await page.goto(eventPath);
    await expect(page).toHaveURL((url) => url.pathname === eventPath);
  } finally {
    await context.close();
  }
});
