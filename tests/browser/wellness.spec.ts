import { expect, test } from "@playwright/test";

test("Wellness stays visible and selected through keyboard discovery and reload", async ({
  page,
}, testInfo) => {
  await page.goto("/?discipline=Wellness");
  await expect(page).toHaveURL(
    /\/explore\?discipline=Wellness(?:&view=(?:list|map))?$/,
  );
  const category = page.locator('input[name="discipline"][value="Wellness"]');
  await expect(category).toBeChecked();
  await page.reload();
  await expect(category).toBeChecked();
  await page.locator(".explore-category-filter summary").press("Enter");
  await category.focus();
  await expect(category).toBeFocused();
  await expect(category).toHaveCSS("outline-style", "solid");
  await expect(page.locator(".coach-results")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("wellness-explore.png"),
    fullPage: true,
  });
});
