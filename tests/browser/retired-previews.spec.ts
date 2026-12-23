import { expect, test } from "@playwright/test";

test("retired previews lead to current pages or return 404", async ({
  request,
  baseURL,
}) => {
  const booking = "20200000-0000-4000-8000-000000000001";
  for (const [oldPath, destination] of [
    ["/coming-soon", "/"],
    ["/my-coaches?section=requests", "/my-communities"],
    ["/sessions/preview?view=past", "/sessions"],
    ["/sessions/preview?view=requests", "/sessions#booking-requests"],
    ["/sessions/preview?view=bogus", "/sessions"],
    [`/sessions/preview/${booking}?view=past`, `/sessions/${booking}`],
  ]) {
    const response = await request.get(oldPath, { maxRedirects: 0 });
    expect(response.status(), oldPath).toBe(307);
    expect(new URL(response.headers().location!, baseURL).href).toBe(
      new URL(destination, baseURL).href,
    );
  }

  for (const path of [
    "/api/connections/pending-count?role=athlete",
    "/preview/booking-page",
    "/sessions/preview/invalid-id",
  ])
    expect((await request.get(path)).status(), path).toBe(404);
});

test("the old waitlist opens Home and Get the app reaches the current app preview", async ({
  page,
}) => {
  await page.goto("/coming-soon");
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: /Discover what.s next/ }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /waitlist/i })).toHaveCount(0);
  await page.getByRole("link", { name: "Get the app" }).press("Enter");
  await expect(page).toHaveURL(/\/coming-soon\/app$/);
  await expect(
    page.getByRole("heading", { name: "The MovX app is coming soon" }),
  ).toBeVisible();
  await expect(page.locator(".movx-app-coming-soon")).toHaveCSS(
    "display",
    "grid",
  );
  await page.getByRole("link", { name: "Back to home" }).press("Enter");
  await expect(page).toHaveURL(/\/$/);
});
