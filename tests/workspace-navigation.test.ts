import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceNavigationItems } from "@/components/workspace-navigation";
import { COACH_WORKSPACE_DESTINATIONS } from "@/components/coach-workspace-destinations";
import { selectedCoachWorkspaceDestination } from "@/features/coaches/coach-workspace-view";
import { navigationForActor, isNavigationHrefActive } from "@/components/shell";
import type { ActorSnapshot } from "@/auth/actor-contracts";

const athlete: ActorSnapshot = {
  status: "authorized",
  profile: {
    slug: "fixture",
    displayName: "Fixture",
    avatarUrl: null,
    coachPortraitUrl: null,
  },
  demoRun: { slug: "fixture", name: "Fixture" },
  role: "member",
  coachAccessStatus: "not-applied",
};

test("personal navigation selects bookings, communities or settings, including during query loading", () => {
  for (const [pathname, selectedHref] of [
    ["/", null],
    ["/sessions", "/sessions"],
    ["/sessions/groups", "/sessions"],
    ["/sessions/booking-id", "/sessions"],
    ["/sessions/preview", "/sessions"],
    ["/sessions/preview/booking-id", "/sessions"],
    ["/sessions/booking-other", "/sessions"],
    ["/my-communities/history", "/my-communities"],
    ["/settings", "/settings"],
    ["/settings-other", null],
    ["/account", null],
    ["/sessions-other", null],
    ["/coaches/fixture", null],
  ] as const) {
    const navigation = navigationForActor(athlete, pathname);
    for (const item of navigation)
      assert.equal(
        isNavigationHrefActive(pathname, item.href),
        item.href === selectedHref,
      );
    for (const mobile of [false, true])
      for (const viewValues of [[], ["bookings"], null]) {
        const html = renderToStaticMarkup(
          createElement(WorkspaceNavigationItems, {
            navigation,
            pathname: pathname,
            mobile,
            viewValues,
          }),
        );
        const current = [
          ...html.matchAll(/<a\b[^>]*aria-current="page"[^>]*>/g),
        ];
        assert.equal(current.length, selectedHref ? 1 : 0, pathname);
        if (selectedHref)
          assert.ok(current[0][0].includes(`href="${selectedHref}"`));
      }
  }
});

test("personal subdomain Settings opens the canonical app without retargeting bookings", () => {
  const html = renderToStaticMarkup(
    createElement(WorkspaceNavigationItems, {
      navigation: navigationForActor(athlete, "/sessions"),
      pathname: "/sessions",
      personalSettingsHref: "https://uat.movx.club/settings",
      mobile: true,
      viewValues: [],
    }),
  );
  assert.match(html, /aria-current="page"[^>]*href="[/]sessions"/);
  assert.match(
    html,
    /aria-label="Settings"[^>]*href="https:\/\/uat.movx.club\/settings"/,
  );
});

const cases = [
  ["/coach", [], "schedule"],
  ["/coach", ["bookings"], "bookings"],
  ["/coach/get-started", [], null],
  ["/coach", ["schedule"], "schedule"],
  ["/coach", ["unknown"], "schedule"],
  ["/coach", ["bookings", "bookings"], "schedule"],
  ["/coach/events", ["bookings"], "events"],
  ["/coach/events/new", [], "events"],
  ["/coach/events/example/edit", [], "events"],
  ["/coach/marketing", ["bookings"], "marketing"],
  ["/coach/marketing/campaigns", [], "marketing"],
  ["/coach/marketing-other", [], null],
  ["/coach/settings", ["bookings"], "settings"],
  ["/coach/settings/email-notifications", [], "settings"],
  ["/coach/settings-other", [], null],
  ["/coach/sessions/example", [], "bookings"],
  ["/coach/bookings/new", [], "bookings"],
  ["/coach/bookings/new-other", [], null],
  ["/coach/session-types", [], "bookings"],
  ["/coach/athletes", ["bookings"], "athletes"],
  ["/coach/athletes/example", [], "athletes"],
  ["/coach-other", [], null],
  ["/coaches/daniel-park", [], null],
  ["/events/example", [], null],
  ["/coach/events-other", [], null],
  ["/coach/athletes-other", [], null],
] as const;

test("coach selection matches strict server query handling and exact nested routes", () => {
  for (const [path, values, expected] of cases)
    assert.equal(
      selectedCoachWorkspaceDestination(path, values),
      expected,
      `${path}: ${values}`,
    );
});
test("desktop and mobile expose one selected coach destination without ambiguous /coach prefix matching", () => {
  for (const mobile of [false, true])
    for (const [path, viewValues, expected] of cases) {
      const html = renderToStaticMarkup(
        createElement(WorkspaceNavigationItems, {
          navigation: COACH_WORKSPACE_DESTINATIONS,
          pathname: path,
          viewValues,
          mobile,
        }),
      );
      const links = [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
      const current = links.filter((link) =>
        link.includes('aria-current="page"'),
      );
      const href = COACH_WORKSPACE_DESTINATIONS.find(
        (item) => item.id === expected,
      )?.href;
      assert.equal(current.length, href ? 1 : 0);
      if (href) assert.ok(current[0].includes(`href="${href}"`));
      assert.deepEqual(
        links.map((link) => /href="([^"]+)"/.exec(link)?.[1]),
        [
          "/coach/events",
          "/coach?view=schedule",
          "/coach/session-types",
          "/coach/athletes",
          "/coach/marketing",
          "/coach/settings",
        ],
      );
    }
});
test("prerender fallback retains usable links without inventing query selection", () => {
  const html = renderToStaticMarkup(
    createElement(WorkspaceNavigationItems, {
      navigation: COACH_WORKSPACE_DESTINATIONS,
      pathname: "/coach",
      viewValues: null,
    }),
  );
  assert.equal((html.match(/<a /g) ?? []).length, 6);
  assert.doesNotMatch(html, /aria-current/);
});
