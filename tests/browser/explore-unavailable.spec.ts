import { expect, test } from "@playwright/test";

test("unavailable Communities retains search and retry without substitute coaches", async ({
  page,
}, testInfo) => {
  await page.goto("/explore?discipline=Boxing&discipline=Fitness&view=list");
  const unavailable = page.getByText("Results unavailable", { exact: true });
  test.skip(
    !(await unavailable.isVisible()),
    "Requires the configuration-free production preview.",
  );
  await page.setViewportSize({
    width: testInfo.project.name === "mobile" ? 375 : 1440,
    height: 1040,
  });
  const search = page.getByRole("searchbox", { name: "Search communities" });
  await expect(search).toBeVisible();
  await search.fill("patient footwork");
  await search.press("Enter");
  const target =
    "/explore/communities?query=patient+footwork&category=Boxing&category=Fitness&host=coach";
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/explore/communities" &&
      url.searchParams.get("query") === "patient footwork" &&
      url.searchParams.getAll("category").join(",") === "Boxing,Fitness" &&
      url.searchParams.get("host") === "coach",
  );
  await expect(unavailable).toBeVisible();
  await expect(page.locator(".explore-card")).toHaveCount(0);
  const retry = page.getByRole("link", { name: "Try again", exact: true });
  await expect(retry).toHaveAttribute("href", target);
  await retry.press("Enter");
  await expect(unavailable).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("explore-unavailable.png"),
    fullPage: true,
  });
});
