import { setExploreCategories } from "./explore-controls";
import directoryFixture from "../fixtures/public-browser-directory.json" with { type: "json" };
import { expect, test } from "@playwright/test";

// A valid local style makes view/navigation checks independent of tile latency.
// The actual MapLibre component, coordinates and public directory still run.
test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", (route) =>
    route.fulfill({
      json: {
        version: 8,
        sources: {},
        layers: [
          {
            id: "background",
            type: "background",
            paint: { "background-color": "#edf2e8" },
          },
        ],
      },
    }),
  );
});

test("Explore typed filters, native categories and clear preserve the active view through history", async ({
  page,
}) => {
  await page.goto("/explore?q=footwork&location=Berlin&view=map");
  const search = page.getByRole("form", { name: "Search coaches" });
  const discipline = search.locator(
    'input[type="checkbox"][name="discipline"][value="Muay Thai"]',
  );
  await setExploreCategories(page, ["Boxing"]);
  await expect(page).toHaveURL(
    /q=footwork&discipline=Boxing&location=Berlin&view=map$/,
  );
  await expect(
    search.locator('input[name="discipline"][value="Boxing"]'),
  ).toBeChecked();
  await search.locator(".explore-location-filter summary").click();
  await search.getByLabel("Where in Berlin?").press("Enter");
  await expect(page).toHaveURL(
    /q=footwork&discipline=Boxing&location=Berlin&view=map$/,
  );
  await expect(
    search.locator('input[name="discipline"][value="Boxing"]'),
  ).toBeChecked();
  await setExploreCategories(page, ["Muay Thai"]);
  await expect(page).toHaveURL(
    /q=footwork&discipline=Muay\+Thai&location=Berlin&view=map$/,
  );
  await page.reload();
  await expect(discipline).toBeChecked();
  await page.getByRole("link", { name: "Clear search" }).click();
  await expect(page).toHaveURL(/\/explore\?view=map$/);
  await expect(search.locator('input[name="discipline"]:checked')).toHaveCount(
    0,
  );
  await expect(search.getByLabel("Search coach or focus")).toHaveValue("");
  await page.goBack();
  await expect(discipline).toBeChecked();
  await expect(search.getByLabel("Search coach or focus")).toHaveValue(
    "footwork",
  );
  await page.goForward();
  await expect(page).toHaveURL(/\/explore\?view=map$/);
  await search
    .getByLabel("Search coach or focus")
    .fill("no-such-coach-dev0236");
  await search.getByLabel("Search coach or focus").press("Enter");
  await expect(
    page.getByRole("heading", { name: "No coaches match these filters." }),
  ).toBeVisible();
  await expect(page.locator(".compact-coach-card.result")).toHaveCount(0);
  await expect(page.locator(".location-map-marker")).toHaveCount(0);
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/explore\?view=map$/);
  await expect(page.locator(".compact-coach-card.result")).toHaveCount(
    directoryFixture.coaches.length,
  );
});

test("Explore owns coach search and cards while Home links into discovery", async ({
  page,
}, testInfo) => {
  const widths =
    testInfo.project.name === "mobile" ? [375, 430] : [768, 1024, 1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 1040 });
    await page.goto("/explore?view=list");
    const search = page.getByRole("form", { name: "Search coaches" });
    const query = search.getByLabel("Search coach or focus");
    await query.focus();
    await page.keyboard.press("Tab");
    await expect(
      search.getByRole("button", { name: "Search coaches" }),
    ).toBeFocused();
    const cards = page.locator(".compact-coach-card.result");
    await expect(cards).toHaveCount(directoryFixture.coaches.length);
    await expect(
      cards.first().locator(".coach-card-introduction"),
    ).toBeVisible();
    await expect(
      cards
        .filter({
          has: page.getByRole("heading", { name: "Daniel Park", exact: true }),
        })
        .locator(".avatar img"),
    ).toHaveAttribute("src", "/images/coaches/daniel-park.webp");
    const sam = cards.filter({
      has: page.getByRole("heading", { name: "Sam Lee", exact: true }),
    });
    await expect(sam.locator(".avatar img")).toHaveCount(0);
    await expect(sam.locator(".avatar")).toHaveText("SL");
    const containedActions = await cards.evaluateAll((rows) =>
      rows.every((card) => {
        const bounds = card.getBoundingClientRect();
        return [...card.querySelectorAll(".compact-coach-actions > *")].every(
          (action) => {
            const rect = action.getBoundingClientRect();
            return (
              rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
            );
          },
        );
      }),
    );
    expect(containedActions).toBe(true);

    const gridColumns = await page
      .locator(".coach-card-grid")
      .evaluate(
        (element) =>
          getComputedStyle(element).gridTemplateColumns.split(" ").length,
      );
    expect(gridColumns).toBe(width <= 760 ? 1 : width <= 1100 ? 2 : 3);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`explore-${width}.png`),
      fullPage: true,
    });
    await cards.first().scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath(`explore-cards-${width}.png`),
    });
    // Stress wrapping using temporary browser-only content, then reload below.
    await cards.first().evaluate((card) => {
      card.querySelector("h3")!.textContent = "Avery".repeat(35);
      card.querySelector(".compact-coach-location strong")!.textContent =
        "LongTrainingPlace".repeat(25);
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.goto("/");
    await expect(
      page.getByRole("searchbox", { name: "Search coach or focus" }),
    ).toHaveCount(1);
    await expect(page.locator(".coach-map-panel")).toHaveCount(0);
    await expect(
      page.getByRole("heading", {
        name: "Discover what’s next in fitness & wellness",
      }),
    ).toBeVisible();
  }
});

test("Explore discipline aliases and explicit view survive query GET without JavaScript", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop");
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1440, height: 1040 },
  });
  const page = await context.newPage();
  try {
    await page.goto("/explore?discipline=bjj&view=list");
    const search = page.getByRole("form", { name: "Search coaches" });
    await search.getByLabel("Search coach or focus").fill("escapes");
    await search.locator(".explore-location-filter summary").click();
    await search.getByLabel("Where in Berlin?").fill(" Berlin ");
    await search
      .getByRole("button", { name: "Search coaches" })
      .click({ force: true });
    await expect(page).toHaveURL(
      /q=escapes&discipline=Brazilian\+Jiu-Jitsu&location=Berlin&view=list$/,
    );
    await expect(
      search.locator('input[name="discipline"][value="Brazilian Jiu-Jitsu"]'),
    ).toBeChecked();
    await expect(
      page.getByRole("heading", { name: "Idris Malik", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Clear search" })
      .click({ force: true });
    await expect(page).toHaveURL(/\/explore\?view=list$/);
    await expect(page.locator(".compact-coach-card.result")).toHaveCount(
      directoryFixture.coaches.length,
    );
  } finally {
    await context.close();
  }
});
