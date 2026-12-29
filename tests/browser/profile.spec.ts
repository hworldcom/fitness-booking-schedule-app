import { expect, test } from "@playwright/test";

test("guests and preview visitors are never assigned a personal identity", async ({
  page,
}, testInfo) => {
  await page.goto("/");

  const accountMenu = page.getByRole("button", { name: /^Account menu for / });
  await expect(
    page.getByRole("link", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(accountMenu).toHaveCount(0);

  await page.goto("/profile");
  const destination = new URL(page.url());
  if (destination.pathname === "/sign-in") {
    expect(destination.searchParams.get("returnTo")).toBe("/profile");
    await expect(page.getByLabel("Email address")).toBeVisible();
  } else {
    expect(destination.pathname).toBe("/profile");
    await expect(
      page.getByRole("heading", {
        name: "Create an account to make this space yours.",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Go to sign-in" }),
    ).toHaveAttribute("href", "/sign-in");
  }

  await expect(accountMenu).toHaveCount(0);
  await expect(page.locator(".account-profile-workspace")).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("account-profile-boundary.png"),
    fullPage: true,
  });
});
