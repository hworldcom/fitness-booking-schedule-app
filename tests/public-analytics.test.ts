import assert from "node:assert/strict";
import test from "node:test";
import { sanitizePublicPageView } from "../src/features/public/analytics-policy";

test("counts a public page view with only its origin and path", () => {
  assert.deepEqual(
    sanitizePublicPageView(
      {
        type: "pageview",
        url: "https://movx.club/explore/communities?query=sample%40example.test#map",
      },
      "https://example.test/",
    ),
    { type: "pageview", url: "https://movx.club/explore/communities" },
  );
});

test("drops events outside the public production allowlist", () => {
  for (const url of [
    "https://movx.club/messages?coach=sample-account",
    "https://movx.club/gym-team/invitations/sample-token",
    "https://movx.club/@sample-coach",
    "https://movx.club/explore/private",
    "https://uat.movx.club/explore",
    "https://movx-preview.vercel.app/explore",
    "http://localhost:3100/explore",
    "https://movx.club.example.test/explore",
    "invalid-url",
  ]) {
    assert.equal(sanitizePublicPageView({ type: "pageview", url }, ""), null);
  }
  assert.equal(
    sanitizePublicPageView(
      { type: "event", url: "https://movx.club/explore" },
      "",
    ),
    null,
  );
});

test("drops a page view when the SDK referrer would carry details beyond an origin", () => {
  for (const referrer of [
    "https://movx.club/messages",
    "https://example.test/?token=sample",
    "https://example.test/#sample",
    "invalid-url",
  ]) {
    assert.equal(
      sanitizePublicPageView(
        { type: "pageview", url: "https://movx.club/" },
        referrer,
      ),
      null,
    );
  }
});
