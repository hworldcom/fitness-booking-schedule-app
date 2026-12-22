import { expect, test } from "@playwright/test";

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

test("selected coach profile location stays geographically anchored while zooming out", async ({
  page,
}, testInfo) => {
  await page.goto("/coaches/daniel-park");

  const mapPanel = page.getByRole("region", {
    name: "Daniel Park training locations map",
  });
  await expect(
    mapPanel.getByLabel("Daniel Park training locations"),
  ).toBeVisible({ timeout: 30_000 });
  const chimosaMarker = mapPanel.getByRole("button", {
    name: /Select training location 2: Chimosa/,
  });
  const tempelhoferMarker = mapPanel.getByRole("button", {
    name: /Select training location 1: Tempelhofer Feld/,
  });
  await chimosaMarker.click();
  await expect(chimosaMarker).toHaveAttribute("aria-pressed", "true");

  for (let zoomStep = 0; zoomStep < 5; zoomStep += 1) {
    await mapPanel.getByRole("button", { name: "Zoom out" }).click();
    await page.waitForTimeout(400);
  }
  await expect
    .poll(() =>
      chimosaMarker.evaluate((marker) => {
        const style = getComputedStyle(marker);
        return Object.freeze({ position: style.position, scale: style.scale });
      }),
    )
    .toEqual({ position: "absolute", scale: "none" });
  const markerCenters = await Promise.all(
    [chimosaMarker, tempelhoferMarker].map((marker) =>
      marker.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return Object.freeze({
          x: bounds.left + bounds.width / 2,
          y: bounds.top + bounds.height / 2,
        });
      }),
    ),
  );
  const mapBounds = await mapPanel
    .locator(".coach-map-canvas")
    .evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return Object.freeze({
        left: bounds.left,
        top: bounds.top,
        right: bounds.right,
        bottom: bounds.bottom,
      });
    });
  for (const center of markerCenters) {
    expect(center.x).toBeGreaterThanOrEqual(mapBounds.left);
    expect(center.x).toBeLessThanOrEqual(mapBounds.right);
    expect(center.y).toBeGreaterThanOrEqual(mapBounds.top);
    expect(center.y).toBeLessThanOrEqual(mapBounds.bottom);
  }
  expect(
    Math.hypot(
      markerCenters[0]!.x - markerCenters[1]!.x,
      markerCenters[0]!.y - markerCenters[1]!.y,
    ),
  ).toBeLessThan(40);
  await page.screenshot({
    path: testInfo.outputPath("chimosa-selected-zoomed-out.png"),
    fullPage: true,
  });
});

test("guest opens a coach profile without fabricated availability", async ({
  page,
}, testInfo) => {
  await page.goto("/coaches/sam-lee");

  await expect(
    page.getByRole("heading", { name: "Sam Lee", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Muay Thai", { exact: true })).toBeVisible();
  await expect(
    page
      .locator(".coach-website-facts")
      .getByRole("link", { name: /Northside Combat/ }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Training locations" })
      .getByText("Northside Combat", { exact: true }),
  ).toBeVisible();
  const profileMap = page.getByRole("region", {
    name: "Sam Lee training locations map",
  });
  const profileMapCanvas = profileMap.getByLabel("Sam Lee training locations");
  const profileMapUnavailable = profileMap.getByText("Map unavailable", {
    exact: true,
  });
  await expect(profileMapCanvas.or(profileMapUnavailable)).toBeVisible({
    timeout: 30_000,
  });
  const locationRow = page
    .locator(".public-coach-locations li")
    .filter({ hasText: "Northside Combat" });
  const locationButton = locationRow.getByRole("button", {
    name: "Show Northside Combat on the map",
  });
  await expect(locationButton).toBeVisible();
  await expect(
    locationRow.locator(".public-coach-location-key svg"),
  ).toBeVisible();
  await expect(locationRow.locator(".public-coach-location-key")).toHaveText(
    "",
  );
  if (await profileMapCanvas.isVisible()) {
    const locationMarker = profileMap.getByRole("button", {
      name: /Select training location: Northside Combat/,
    });
    await expect(locationMarker).toBeVisible();
    await expect(locationMarker).toHaveAttribute("aria-pressed", "true");
    expect(await locationMarker.getAttribute("data-marker-color")).toBe(
      await locationRow.getAttribute("data-location-color"),
    );
    await locationButton.focus();
    await expect(locationButton).toBeFocused();
    await locationButton.press("Enter");
    await expect(locationButton).toHaveAttribute("aria-pressed", "true");
  } else {
    await expect(locationButton).toBeDisabled();
    await expect(
      profileMap.getByText(/remains available in the list below/),
    ).toBeVisible();
  }
  await expect(page.getByText("Primary base", { exact: true })).toBeVisible();
  const schedule = page.getByRole("region", {
    name: "Private availability",
  });
  await expect(schedule.getByRole("status").locator("strong")).toHaveText("0");
  await expect(schedule.getByRole("status")).toContainText("open slots");
  await expect(schedule.getByRole("status")).toContainText(
    "in the next 7 days",
  );
  await expect(
    schedule.getByRole("link", {
      name: "Sign in to view schedule",
      exact: true,
    }),
  ).toHaveAttribute("href", /\/sign-in\?returnTo=/);
  await expect(
    schedule.getByRole("button", { name: /request|book/i }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Sign in to view schedule" }),
  ).toHaveAttribute("href", /\/sign-in\?returnTo=/);
  await expect(page.getByText(/not live tracking/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to coaches" }),
  ).toHaveAttribute("href", "/explore");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("coach-profile.png"),
    fullPage: true,
  });
});

test("coach profile keeps its complete location list when the map provider fails", async ({
  page,
}) => {
  await page.route("https://tiles.openfreemap.org/**", (route) =>
    route.abort("failed"),
  );
  await page.goto("/coaches/sam-lee");

  const locations = page.getByRole("region", { name: "Training locations" });
  await expect(
    locations.getByText("Northside Combat", { exact: true }),
  ).toBeVisible();
  await expect(
    locations.getByText(/Near Amerika-Gedenkbibliothek/),
  ).toBeVisible();
  await expect(
    locations.getByText("Map unavailable", { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    locations.getByRole("button", {
      name: "Show Northside Combat on the map",
    }),
  ).toBeDisabled();
  const summary = page
    .getByRole("region", { name: "Private availability" })
    .getByRole("status");
  await expect(summary.locator("strong")).toHaveText("0");
  await expect(summary).toContainText("open slots");
  await expect(summary).toContainText("in the next 7 days");
});

test("coach workspace stays protected and exposes no placeholder controls", async ({
  page,
}) => {
  await page.goto("/coach");
  const destination = new URL(page.url());
  if (destination.pathname === "/sign-in") {
    const continuation = new URL(
      destination.searchParams.get("returnTo")!,
      destination.origin,
    );
    expect(continuation.pathname).toBe("/coach");
    expect(continuation.search).toBe("");
  } else {
    await expect(
      page.getByRole("heading", {
        name: "Sign in to manage coach availability.",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Browse coaches" }),
    ).toHaveAttribute("href", "/explore");
  }
  await expect(page.getByText("Analytics", { exact: true })).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("coach profile setup stays behind application identity", async ({
  page,
}) => {
  await page.goto("/profile/coach");
  const destination = new URL(page.url());
  if (destination.pathname === "/sign-in") {
    expect(destination.searchParams.get("returnTo")).toBe("/profile/coach");
  } else {
    await expect(
      page.getByRole("heading", {
        name: "Sign in to create your coach profile.",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Browse coaches" }),
    ).toHaveAttribute("href", "/explore");
  }
});
