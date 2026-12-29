import { expect, test } from "@playwright/test";

test("retired previews lead to current pages or return 404", async ({
  request,
  baseURL,
}) => {
  const booking = "20200000-0000-4000-8000-000000000001";
  const gym = "20200000-0000-4000-8000-000000000002";
  for (const [oldPath, destination, status = 307] of [
    ["/coming-soon?returnTo=https://example.com", "/"],
    ["/my-coaches?section=requests", "/my-communities"],
    ["/my-coaches?status=connected", "/my-communities"],
    ["/how-it-works/athletes?old=1", "/how-it-works", 308],
    ["/events", "/explore"],
    ["/events?view=list&view=map", "/explore"],
    [
      "/events?location=Mitte+%26+Wedding&view=map&afterId=old&returnTo=%2Fmessages",
      "/explore?area=Mitte+%26+Wedding&layout=map&format=group&format=event",
    ],
    ["/sessions/calendar?date=2026-10-28", "/sessions"],
    ["/sessions/routine?returnTo=%2Fmessages", "/sessions"],
    ["/sessions/preview?view=past", "/sessions"],
    ["/sessions/preview?view=requests", "/sessions#booking-requests"],
    ["/sessions/preview?view=requests&view=requests", "/sessions"],
    ["/sessions/preview?view=bogus", "/sessions"],
    [`/sessions/preview/${booking}?view=past`, `/sessions/${booking}`],
    [`/gyms/${gym}/messages?member=${booking}`, `/messages?gym=${gym}`],
  ] as const) {
    for (const method of ["GET", "HEAD"]) {
      const response = await request.fetch(oldPath, {
        method,
        maxRedirects: 0,
      });
      expect(response.status(), `${method} ${oldPath}`).toBe(status);
      expect(new URL(response.headers().location!, baseURL).href).toBe(
        new URL(destination, baseURL).href,
      );
    }
  }

  for (const path of [
    "/api/connections/pending-count?role=athlete",
    "/preview/booking-page",
    "/sessions/preview/invalid-id",
    `/sessions/preview/${booking}/edit`,
    "/gyms/invalid-id/messages",
  ])
    expect((await request.get(path)).status(), path).toBe(404);
});

test("the old Customers requests tab opens Community members without carrying search filters", async ({
  request,
  baseURL,
}) => {
  const response = await request.get("/coach/athletes?section=requests&q=old", {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(307);
  expect(new URL(response.headers().location!, baseURL).href).toBe(
    new URL("/coach/athletes?section=members", baseURL).href,
  );
});

test("the compatibility Events API rejects ambiguous filters", async ({
  request,
}) => {
  const response = await request.get("/api/events?view=list&view=map");
  expect(response.status()).toBe(400);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.json()).toEqual({ status: "invalid" });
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
