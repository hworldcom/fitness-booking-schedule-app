import { expect, test } from "@playwright/test";

test("Wellness stays visible and selected through keyboard discovery and reload", async ({
  page,
}, testInfo) => {
  await page.goto("/?discipline=Wellness");
  await expect(page).toHaveURL(
    /\/explore\/communities\?category=Wellness&host=coach$/,
  );
  const filters = page.getByRole("button", { name: /Filters/ });
  await filters.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Filters" });
  const category = dialog.getByRole("checkbox", { name: "Wellness" });
  await expect(category).toBeChecked();
  await category.focus();
  await expect(category).toBeFocused();
  const boxing = dialog.getByRole("checkbox", { name: "Boxing", exact: true });
  await boxing.press("Space");
  await dialog.getByRole("button", { name: "Apply filters" }).press("Enter");
  await expect(page).toHaveURL(
    /\/explore\/communities\?category=Boxing&category=Wellness&host=coach$/,
  );
  await page.reload();
  await filters.press("Enter");
  await expect(category).toBeChecked();
  await expect(boxing).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(filters).toBeFocused();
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
