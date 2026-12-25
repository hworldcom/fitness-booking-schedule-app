import { expect, test, type Page } from "@playwright/test";

const headline = "Discover what’s next in fitness & wellness";

async function openPublicPartners(page: Page) {
  const menu = page.locator(".public-mobile-menu > summary");
  if (await menu.isVisible()) await menu.click();
  const partners = page.locator(".public-partner-menu > summary:visible");
  await partners.focus();
  await page.keyboard.press("Enter");
  return partners;
}

test("Home opens Explore from its search and public navigation", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Discover what’s next in fitness & wellness/);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: headline })).toBeVisible();
  await expect(
    main.getByText("find trainings and events near you", { exact: true }),
  ).toBeVisible();
  const form = main.getByRole("form", { name: "Search coaches" });
  const input = form.getByRole("searchbox", { name: "Search coach or focus" });
  const search = form.getByRole("button", { name: "Search", exact: true });
  await expect(form).toHaveAttribute("action", "/explore/communities");
  await expect(input).toHaveAttribute("maxlength", "80");
  await expect(input).toHaveAttribute(
    "placeholder",
    "Search Boxing, wellness ...",
  );
  await expect(input).toHaveAccessibleDescription("Search area Berlin");
  await expect(form.locator("#home-search-area")).toBeVisible();
  await expect(search).toBeInViewport();
  await input.fill("  Muay  Thai & Boxing  ");
  await input.press("Enter");
  await expect(page).toHaveURL(
    /\/explore\/communities\?query=Muay\+Thai\+%26\+Boxing&area=Berlin$/,
  );
  await expect(
    page.getByRole("searchbox", { name: "Search communities" }),
  ).toHaveValue("Muay Thai & Boxing");

  for (const blank of ["", "   "]) {
    await page.goto("/");
    await input.fill(blank);
    await search.click();
    await expect(page).toHaveURL(/\/explore\/communities\?area=Berlin$/);
  }

  await page.goto("/");
  const menu = page.locator(".public-mobile-menu > summary");
  if (await menu.isVisible()) await menu.click();
  const navigation = page.getByRole("navigation", {
    name: "Public navigation",
  });
  await expect(
    navigation.getByRole("link", { name: "Events", exact: true }),
  ).toHaveCount(0);
  await navigation
    .getByRole("link", { name: "Explore", exact: true })
    .press("Enter");
  await expect(page).toHaveURL(/\/explore$/);
  await expect(
    page.getByRole("heading", { name: "Explore Classes & events" }),
  ).toBeAttached();

  await page.goto("/?discipline=bjj&q=ignored");
  await expect(page).toHaveURL(
    /\/explore\/communities\?category=Brazilian\+Jiu-Jitsu&host=coach$/,
  );
  await page.goto("/?view=map&q=ignored");
  await expect(page).toHaveURL(/\/$/);
  await expect(main.getByRole("heading", { name: headline })).toBeVisible();
});

test("Get the app opens its public coming-soon page", async ({ page }) => {
  await page.goto("/");
  const appLink = page.getByRole("link", { name: "Get the app", exact: true });
  await appLink.press("Enter");
  await expect(page).toHaveURL(/\/coming-soon\/app$/);
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "The MovX app is coming soon" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to home" }).press("Enter");
  await expect(page).toHaveURL(/\/$/);
  await expect(appLink).toBeVisible();
});

test("Explore opens location below its controls and uses geolocation only on request", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    let succeeds: PositionCallback | undefined;
    let fails: PositionErrorCallback | null | undefined;
    Object.defineProperty(navigator.geolocation, "getCurrentPosition", {
      value: (
        success: PositionCallback,
        failure?: PositionErrorCallback | null,
      ) => {
        succeeds = success;
        fails = failure;
        const html = document.documentElement;
        html.dataset.locationRequests = String(
          Number(html.dataset.locationRequests ?? 0) + 1,
        );
      },
    });
    window.addEventListener("fixture-location", (event) => {
      if ((event as CustomEvent<boolean>).detail) {
        succeeds?.({
          coords: { latitude: 52.51234, longitude: 13.44567, accuracy: 80 },
        } as GeolocationPosition);
      } else {
        fails?.({ code: 1 } as GeolocationPositionError);
      }
    });
  });
  const respond = (allowed: boolean) =>
    page.evaluate((detail) => {
      window.dispatchEvent(new CustomEvent("fixture-location", { detail }));
    }, allowed);
  await page.route("https://tiles.openfreemap.org/**", (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.goto("/explore");
  const berlin = page.getByRole("button", { name: "Berlin", exact: true });
  const trigger = page.locator(".explore-location-button");
  const picker = page.getByRole("group", { name: "Location", exact: true });
  const locate = picker.getByRole("button", { name: "Use current location" });
  const nearMe = page.getByRole("button", { name: "Near me", exact: true });
  const requests = page.locator("html");
  await berlin.press("Enter");
  await expect(picker).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(picker.getByRole("button")).toHaveCount(2);
  await expect(picker.getByRole("searchbox")).toHaveCount(0);
  await expect(picker.getByRole("button", { name: "Berlin" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(requests).not.toHaveAttribute("data-location-requests", /\d/);
  const bounds = await picker.boundingBox();
  const searchBar = await page.locator(".explore-search-pill").boundingBox();
  const viewport = page.viewportSize()!;
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
  expect(bounds!.x + bounds!.width / 2).toBeCloseTo(
    searchBar!.x + searchBar!.width / 2,
    0,
  );
  expect(bounds!.y).toBeGreaterThanOrEqual(searchBar!.y + searchBar!.height);
  expect(bounds!.y).toBeLessThanOrEqual(searchBar!.y + searchBar!.height + 8);

  const activitySearch = page.getByRole("searchbox", {
    name: "Search classes and events",
  });
  await activitySearch.click();
  await expect(picker).toHaveCount(0);
  await expect(activitySearch).toBeFocused();
  await trigger.press("Enter");
  await picker.getByRole("button", { name: "Berlin" }).press("Tab");
  await expect(page.getByRole("link", { name: "Show map" })).toBeFocused();
  await expect(picker).toHaveCount(0);
  await trigger.press("Enter");
  await trigger.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toHaveCount(0);
  await trigger.press("Enter");
  await page.keyboard.press("Tab");
  await expect(locate).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(requests).toHaveAttribute("data-location-requests", "1");
  await respond(false);
  await expect(picker.getByRole("alert")).toContainText(
    "permission was denied",
  );
  await expect(locate).toBeEnabled();
  await locate.press("Enter");
  await expect(requests).toHaveAttribute("data-location-requests", "2");
  await page.keyboard.press("Escape");
  await expect(berlin).toBeFocused();
  await respond(true);
  await expect(nearMe).toHaveCount(0);

  await berlin.press("Enter");
  await locate.press("Enter");
  await expect(requests).toHaveAttribute("data-location-requests", "3");
  await respond(true);
  await expect(nearMe).toBeFocused();
  await page
    .getByRole("navigation", { name: "Explore views" })
    .getByRole("link", { name: "Communities", exact: true })
    .click();
  await expect(nearMe).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search communities" });
  await search.fill("Boxing");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/explore\/communities\?query=Boxing$/);
  await expect(nearMe).toBeVisible();

  await page.getByRole("link", { name: "Show map" }).click();
  await expect(
    page.getByRole("img", { name: /requested device location/ }),
  ).toBeVisible();
  await nearMe.press("Enter");
  await expect(picker).toBeVisible();
  const mapControls = await page.locator(".explore-map-actions").boundingBox();
  const mapPicker = await picker.boundingBox();
  expect(mapPicker!.y - (mapControls!.y + mapControls!.height)).toBeCloseTo(
    6,
    0,
  );
  expect(mapPicker!.x).toBeCloseTo(mapControls!.x, 0);
  await expect(locate).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "Berlin" }).press("Enter");
  await expect(picker).toHaveCount(0);
  await expect(berlin).toBeFocused();
  await expect(
    page.getByRole("img", { name: /requested device location/ }),
  ).toHaveCount(0);
  await expect(requests).toHaveAttribute("data-location-requests", "3");
  await expect(page).toHaveURL(
    /\/explore\/communities\?query=Boxing&layout=map$/,
  );
});

test("Explore Filters centres a blurred modal on cards and map", async ({
  page,
}, testInfo) => {
  if (testInfo.project.name === "mobile") {
    await page.setViewportSize({ width: 393, height: 480 });
  }
  await page.route("https://tiles.openfreemap.org/**", (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  const filters = page.getByRole("button", { name: /^Filters/ });
  const dialog = page.getByRole("dialog", { name: "Filters", exact: true });

  async function checkPlacement() {
    await expect(filters).toBeEnabled();
    await filters.press("Enter");
    await expect(dialog).toBeVisible();
    const placement = await dialog.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return {
        x,
        y,
        width,
        height,
        viewportWidth: document.documentElement.clientWidth,
        viewportHeight: document.documentElement.clientHeight,
        modal: element.matches(":modal"),
        blur: getComputedStyle(element, "::backdrop").backdropFilter,
      };
    });
    expect(placement.modal).toBe(true);
    expect(placement.blur).toMatch(/blur\([1-9]/);
    expect(placement.x).toBeGreaterThanOrEqual(0);
    expect(placement.y).toBeGreaterThan(0);
    expect(placement.x + placement.width / 2).toBeCloseTo(
      placement.viewportWidth / 2,
      0,
    );
    expect(placement.y + placement.height / 2).toBeCloseTo(
      placement.viewportHeight / 2,
      0,
    );
  }

  await page.goto("/explore");
  await checkPlacement();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(filters).toBeFocused();

  await checkPlacement();
  await dialog.getByRole("checkbox", { name: "Boxing", exact: true }).check();
  await dialog.getByRole("button", { name: "Apply filters" }).press("Enter");
  await expect(page).toHaveURL(/\/explore\?category=Boxing$/);
  await expect(dialog).toHaveCount(0);

  await page.goto("/explore/communities?layout=map&category=Boxing");
  await checkPlacement();
  await expect(
    dialog.getByRole("checkbox", { name: "Boxing", exact: true }),
  ).toBeChecked();
  await page.mouse.click(4, 4);
  await expect(dialog).toHaveCount(0);
  await expect(filters).toBeFocused();
});

test("public pages reuse one header with Get Started and partner navigation", async ({
  page,
}) => {
  for (const path of [
    "/",
    "/coming-soon/app",
    "/explore",
    "/explore/communities",
    "/events",
    "/how-it-works",
    "/how-it-works/gyms",
    "/how-it-works/coaches",
    "/how-it-works/athletes",
    "/privacy",
    "/get-started",
    "/sign-in",
    "/register",
    "/coaches/daniel-park",
  ]) {
    await page.goto(path);
    const header = page.locator(".public-header");
    const accountEntry = ["/get-started", "/sign-in", "/register"].includes(
      path,
    );
    await expect(header).toHaveCSS(
      "background-color",
      accountEntry ? "rgb(255, 253, 246)" : "rgb(36, 16, 54)",
    );
    await expect(header.locator(".brand")).toHaveCSS(
      "color",
      accountEntry ? "rgb(39, 17, 47)" : "rgb(255, 250, 255)",
    );
    await expect(header.locator(".brand-club")).toHaveCSS(
      "color",
      accountEntry ? "rgb(105, 39, 132)" : "rgb(222, 255, 97)",
    );
    await expect(
      header.getByRole("link", { name: "Get Started", exact: true }),
    ).toBeVisible();
    await expect(
      header.getByRole("link", { name: "Get Started", exact: true }),
    ).toHaveAttribute("href", "/get-started");
    const menu = header.locator(".public-mobile-menu > summary");
    if (await menu.isVisible()) await menu.click();
    await expect(
      header.locator(
        ".public-navigation:visible > a, .public-navigation:visible > details > summary",
      ),
    ).toHaveText([
      "Explore",
      "Create a community",
      "How it works",
      "For gyms & coaches",
    ]);
    await expect(
      header.getByRole("link", { name: "How it works", exact: true }),
    ).toHaveAttribute("href", "/how-it-works");
    await expect(header.locator('a[href="/events"]')).toHaveCount(0);
    await expect(
      header.getByRole("link", { name: "Create a community", exact: true }),
    ).toHaveAttribute("href", "/create-community");
    await expect(
      header.locator(".public-partner-menu > summary:visible"),
    ).toBeVisible();

    if (path.startsWith("/explore")) {
      await expect(
        header.getByRole("link", { name: "Explore", exact: true }),
      ).toHaveCSS("color", "rgb(222, 255, 97)");
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});

test("Get Started brings athletes, coaches and gyms to the real destinations", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("header .auth-status-link")).toHaveAttribute(
    "href",
    "/sign-in",
  );
  await page.getByRole("link", { name: "Get Started", exact: true }).click();
  await expect(page).toHaveURL(/\/get-started$/);
  const chooser = page.getByRole("main");
  await expect(
    chooser.getByRole("heading", { name: "What brings you to MovX?" }),
  ).toBeVisible();
  await expect(page.locator(".public-get-started")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    chooser.getByRole("link", { name: "I’m here to train" }),
  ).toHaveAttribute("href", "/explore");
  await chooser.getByRole("link", { name: "I’m here to train" }).click();
  await expect(page).toHaveURL(/\/explore(?:\?view=(?:list|map))?$/);

  await page.goto("/get-started");
  await chooser
    .getByRole("link", { name: "Create a community", exact: true })
    .click();
  await expect(page).toHaveURL(/\/create-community$/);
  await chooser
    .getByRole("link", { name: /^Coach Publish a booking page/ })
    .click();
  await expect(
    chooser.getByRole("link", { name: "Sign in", exact: true }),
  ).toHaveAttribute(
    "href",
    "/sign-in?returnTo=%2Fprofile%2Fcoach&intent=coach",
  );
  await chooser.getByRole("link", { name: "Create an account" }).click();
  await expect(page).toHaveURL(
    /\/register\?returnTo=%2Fprofile%2Fcoach&intent=coach$/,
  );
  await page.goto("/create-community");
  await chooser
    .getByRole("link", { name: /^Gym or studio Publish your schedule/ })
    .click();
  await expect(
    chooser.getByRole("link", { name: "Create an account" }),
  ).toHaveAttribute("href", "/register?returnTo=%2Fcreate-community%2Fgym");
});

test("contextual registration and the partner menu keep their destinations", async ({
  page,
}) => {
  await page.goto(
    "/sign-in?returnTo=%2Fevents%3Factivity%3DBoxing&intent=coach",
  );
  await page.getByRole("link", { name: "Get Started", exact: true }).click();
  await expect(page).toHaveURL(
    /\/register\?returnTo=%2Fevents%3Factivity%3DBoxing&intent=coach$/,
  );
  await page.goto("/sign-in?returnTo=%2F%2Fexample.test");
  await expect(
    page.getByRole("link", { name: "Get Started", exact: true }),
  ).toHaveAttribute("href", "/get-started");
  await page.goto("/sign-in?returnTo=%2Fget-started");
  await expect(
    page.getByRole("link", { name: "Get Started", exact: true }),
  ).toHaveAttribute("href", "/get-started");

  await page.goto("/explore");
  let partners = await openPublicPartners(page);
  const gyms = page.getByRole("link", { name: /Gyms & studios/ });
  await expect(gyms).toBeVisible();
  await gyms.focus();
  await page.keyboard.press("Escape");
  await expect(partners).toBeFocused();
  await expect(gyms).not.toBeVisible();
  await page.keyboard.press("Enter");
  await gyms.click();
  await expect(page).toHaveURL(/\/how-it-works\/gyms$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Run your gym’s schedule",
  );
  await expect(
    page.getByRole("link", { name: "Apply as a gym" }),
  ).toHaveAttribute("href", "/create-community/gym");
  await expect(gyms).not.toBeVisible();

  await page.goto("/");
  partners = await openPublicPartners(page);
  await expect(partners.locator("..")).toHaveAttribute("open");
  await page
    .getByRole("link", { name: /^Coaches Share a booking page/ })
    .click();
  await expect(page).toHaveURL(/\/how-it-works\/coaches$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Run your coaching business",
  );
  await expect(
    page.getByRole("link", { name: "Apply as a coach" }),
  ).toHaveAttribute("href", "/create-community/coach");
});

test("Home fits the approved widths with motion off and failed artwork", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [
    [320, 568],
    [393, 852],
    [768, 900],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const main = page.getByRole("main");
    const search = main.getByRole("button", { name: "Search", exact: true });
    await expect(main.getByRole("searchbox")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("header .auth-status-link span")).toBeVisible();
    await expect(page.locator(".assistant-entry-floating")).not.toBeVisible();
    await expect(search).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("button", { name: "Pause motion" }),
    ).toHaveCount(0);
    expect(
      await main.evaluate(
        (element) => element.getAnimations({ subtree: true }).length,
      ),
    ).toBe(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`home-${width}.png`),
      fullPage: true,
    });
  }
  await page.route("**/images/home/**", (route) => route.abort());
  await page.reload();
  await expect(page.getByRole("heading", { name: headline })).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("button", { name: "Search" }),
  ).toBeInViewport();
});

test("Home runs varied motion, supports keyboard pause and clears motion when reduced", async ({
  page,
}) => {
  await page.goto("/");
  const hero = page.getByRole("region", { name: headline });
  const control = hero.getByRole("button", { name: "Pause motion" });
  await expect(control).toBeVisible();
  const ball = hero.locator(".movx-ball");
  await expect
    .poll(() =>
      ball.evaluate((element) => element.getAnimations()[0]?.playState),
    )
    .toBe("running");
  const athleteMotion = await hero
    .locator(".movx-jiu-jitsu, .movx-boxer, .movx-muay-thai")
    .evaluateAll((athletes) =>
      athletes.map((athlete) => getComputedStyle(athlete).animationName),
    );
  expect(new Set(athleteMotion).size).toBe(3);
  await control.focus();
  await page.keyboard.press("Space");
  await expect(hero.getByRole("button", { name: "Play motion" })).toBeFocused();
  await expect
    .poll(() =>
      ball.evaluate((element) => element.getAnimations()[0]?.playState),
    )
    .toBe("paused");
  await page.keyboard.press("Space");
  await expect
    .poll(() =>
      ball.evaluate((element) => element.getAnimations()[0]?.playState),
    )
    .toBe("running");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(control).toHaveCount(0);
  await expect
    .poll(() =>
      hero.evaluate(
        (element) => element.getAnimations({ subtree: true }).length,
      ),
    )
    .toBe(0);
});

test("Home links and native partner disclosure work without JavaScript", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: {
      width: testInfo.project.name === "mobile" ? 320 : 1440,
      height: 900,
    },
  });
  try {
    const page = await context.newPage();
    await page.goto("/events");
    await expect(
      page.getByRole("link", { name: "Get Started", exact: true }),
    ).toHaveAttribute("href", "/get-started");
    await page
      .getByRole("link", { name: "Get Started", exact: true })
      .press("Enter");
    await expect(page).toHaveURL(/\/get-started$/);
    await page.getByRole("link", { name: "I’m here to train" }).press("Enter");
    await expect(page).toHaveURL(/\/explore(?:\?view=(?:list|map))?$/);
    await openPublicPartners(page);
    await page.getByRole("link", { name: /Gyms & studios/ }).click();
    await expect(page).toHaveURL(/\/how-it-works\/gyms$/);
    await page
      .getByRole("link", { name: "Apply as a gym", exact: true })
      .press("Enter");
    await expect(
      page.getByRole("heading", { name: "Gym application", exact: true }),
    ).toBeVisible();
    await page.goto("/explore");
    const header = page.locator(".public-header");
    const menu = header.locator(".public-mobile-menu > summary");
    if (await menu.isVisible()) await menu.press("Enter");
    await header
      .getByRole("link", { name: "How it works", exact: true })
      .press("Enter");
    await expect(page).toHaveURL(/\/how-it-works$/);
    await expect(
      page.getByRole("heading", { name: "Start with a class or event" }),
    ).toBeVisible();
    await page.goto("/");
    const input = page.getByRole("searchbox", {
      name: "Search coach or focus",
    });
    await input.fill("  strength  ");
    await input.press("Enter");
    await expect(page).toHaveURL(
      /\/explore\/communities\?query=strength&area=Berlin$/,
    );
    await expect(
      page.getByRole("searchbox", { name: "Search communities" }),
    ).toHaveValue("strength");
    await page.goto("/");
    await page.getByRole("link", { name: "Get the app" }).press("Enter");
    await expect(
      page.getByRole("heading", { name: "The MovX app is coming soon" }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

test("How it works leads directly to athlete benefits and booking guidance", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({
    width: testInfo.project.name === "mobile" ? 320 : 900,
    height: 852,
  });

  await page.goto("/");
  const header = page.locator(".public-header");
  const menu = header.locator(".public-mobile-menu > summary");
  if (await menu.isVisible()) await menu.press("Enter");
  await header
    .getByRole("link", { name: "How it works", exact: true })
    .press("Enter");
  await expect(page).toHaveURL(/\/how-it-works$/);
  await expect(page).toHaveTitle(/How it works/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Find classes, events and private training",
  );

  const benefits = page.getByRole("region", {
    name: "Find a session or a community that fits",
  });
  await expect(
    benefits.getByRole("heading", { name: "Start with a class or event" }),
  ).toBeVisible();
  await expect(
    benefits.getByText(/See who’s hosting and what else they offer in Explore/),
  ).toBeVisible();
  await expect(
    benefits.getByRole("heading", {
      name: "Find a gym or coach that matches your style",
    }),
  ).toBeVisible();
  await expect(
    benefits.getByText(/an upbeat group, a beginner-friendly class/),
  ).toBeVisible();
  await expect(
    benefits.getByRole("heading", {
      name: "Keep training with a community you like",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Explore communities", exact: true }),
  ).toHaveAttribute("href", "/explore/communities");
  await expect(page.locator("#gyms")).toHaveAttribute(
    "href",
    "/how-it-works/gyms",
  );
  await expect(page.locator("#coaches")).toHaveAttribute(
    "href",
    "/how-it-works/coaches",
  );
  await expect(
    benefits.getByRole("heading", {
      name: "Special offers we’re exploring",
    }),
  ).toBeVisible();
  await expect(
    benefits.getByText(
      /discounted workshop spots for approved community members/,
    ),
  ).toBeVisible();

  await page.goto("/how-it-works/athletes#questions");
  await expect(page).toHaveURL(/\/how-it-works#questions$/);
  const confirmation = page
    .locator("summary")
    .filter({ hasText: "When is my booking confirmed?" });
  await confirmation.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(
      /confirms the event separately once it reaches its minimum number of approved participants/,
    ),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(confirmation.locator("..")).not.toHaveAttribute("open");
  const membership = page
    .locator("summary")
    .filter({ hasText: "How do I access member-only events?" });
  await membership.press("Enter");
  await expect(
    membership
      .locator("..")
      .getByText(/Each event has its own approval and confirmation process/),
  ).toBeVisible();
  await membership.press("Enter");
  const google = page
    .locator("summary")
    .filter({ hasText: "Can I sync bookings to Google Calendar?" });
  await google.focus();
  await page.keyboard.press("Enter");
  await expect(google.locator("..")).toHaveAttribute("open");
  await expect(
    google.locator("..").getByText(/eligible upcoming confirmed bookings/),
  ).toBeVisible();
  await expect(
    google
      .locator("..")
      .getByText(
        /Rescheduling or final cancellation in MovX updates your Google Calendar copy/,
      ),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(google.locator("..")).not.toHaveAttribute("open");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("athlete-guide.png"),
    fullPage: true,
  });
  await page
    .getByRole("link", { name: "Browse classes and events", exact: true })
    .press("Enter");
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/explore" &&
      url.searchParams.getAll("format").join(",") === "group,event",
  );
});

const configured = Boolean(
  process.env.DATABASE_URL &&
  process.env.NEXT_PUBLIC_SUPABASE_URL &&
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY &&
  process.env.NEXT_PUBLIC_SITE_URL,
);

test("the public guide’s calendar settings links remain visible and usable at desktop and phone widths", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop");
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.method() !== "HEAD")
      writes.push(new URL(request.url()).pathname);
  });
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/how-it-works");
    const calendar = page.locator("details").filter({
      has: page
        .locator("summary")
        .filter({ hasText: "Can I sync bookings to Google Calendar?" }),
    });
    await calendar.locator("summary").click();
    const connect = calendar.getByRole("link", {
      name: "Connect Google Calendar",
      exact: true,
    });
    await expect(connect).toHaveAttribute(
      "href",
      "/account?section=connected-calendars",
    );
    await connect.focus();
    await expect(connect).toBeFocused();
    await connect.scrollIntoViewIfNeeded();
    const style = await connect.evaluate((link) => {
      const css = getComputedStyle(link);
      return {
        height: link.getBoundingClientRect().height,
        border: Number.parseFloat(css.borderTopWidth),
        background: css.backgroundColor,
      };
    });
    expect(style.height).toBeGreaterThanOrEqual(44);
    expect(style.border).toBeGreaterThanOrEqual(1);
    expect(style.background).not.toBe("rgba(0, 0, 0, 0)");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await calendar.screenshot({
      path: testInfo.outputPath(`calendar-connect-guide-${width}.png`),
    });
    await page.keyboard.press("Enter");
    if (configured) {
      await expect(page).toHaveURL(/\/sign-in\?returnTo=/);
      expect(new URL(page.url()).searchParams.get("returnTo")).toBe(
        "/account?section=connected-calendars",
      );
    } else {
      // The unconfigured preview still gates account controls behind sign-in.
      await expect(page).toHaveURL(/\/account\?section=connected-calendars$/);
      await expect(
        page.getByRole("heading", { name: "Account settings", exact: true }),
      ).toBeVisible();
      await expect(
        page
          .getByRole("main")
          .getByRole("link", { name: "Sign in", exact: true }),
      ).toHaveAttribute(
        "href",
        "/sign-in?returnTo=%2Faccount%3Fsection%3Dconnected-calendars",
      );
    }
  }
  expect(writes).toEqual([]);
});

test("retired personal training bookmarks lead signed-out visitors to booking access", async ({
  page,
  request,
}) => {
  for (const path of [
    "/sessions/calendar?date=2026-10-28&view=week&selected=old-workout",
    "/sessions/routine?date=2026-10-28&timezone=UTC&returnTo=%2Fmessages",
  ]) {
    await page.goto(path);
    if (configured) {
      await expect(page).toHaveURL(/\/sign-in\?returnTo=/);
      expect(new URL(page.url()).searchParams.get("returnTo")).toBe(
        "/sessions",
      );
    } else {
      await expect(page).toHaveURL(/\/sessions$/);
      await expect(
        page.getByRole("heading", { name: "My bookings", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Go to sign-in", exact: true }),
      ).toHaveAttribute("href", "/sign-in?returnTo=%2Fsessions");
    }
    await expect(
      page.getByRole("link", { name: "Plan routine", exact: true }),
    ).toHaveCount(0);
  }
  expect(
    (
      await request.post("/api/training", {
        data: { command: { action: "list" } },
      })
    ).status(),
  ).toBe(404);
});
