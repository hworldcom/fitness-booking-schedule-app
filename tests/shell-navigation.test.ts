import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import type { AuthSessionSnapshot } from "@/auth/contracts";
import { AuthSessionProvider } from "@/auth/client/session-provider";
import { PublicHeader } from "@/components/public-header";
import { isProfilePath } from "@/auth/workspace-view";
import { isNavigationHrefActive } from "@/domain/workspace-navigation";
import {
  isPublicMarketplacePath,
  shouldRenderMobileNavigation,
} from "@/components/shell-routes";
import {
  mobileNavigationForActor,
  navigationForActor,
  workspaceRoleLabel,
} from "@/components/shell-navigation";
import type { CoachAccessStatus } from "@/domain/coaches";

const PUBLIC_PATHS = ["/", "/explore", "/how-it-works"];

function authorizedActor(coachAccessStatus: CoachAccessStatus): ActorSnapshot {
  return {
    status: "authorized",
    profile: {
      slug: "daniel-park",
      displayName: "Daniel Park",
      avatarUrl: null,
      coachPortraitUrl: null,
    },
    demoRun: {
      slug: "local-foundation-2030",
      name: "Local foundation run",
    },
    role: "member",
    coachAccessStatus,
  };
}

test("the shared header gives guests Get Started and keeps verified or recovering identities on their account path", () => {
  function header(
    actor: ActorSnapshot,
    initialSession: AuthSessionSnapshot,
    pathname = "/explore",
  ) {
    return renderToStaticMarkup(
      // eslint-disable-next-line react/no-children-prop -- The provider's typed props require children.
      createElement(AuthSessionProvider, {
        initialSession,
        children: createElement(PublicHeader, {
          actor,
          pathname,
        }),
      }),
    );
  }

  const guest = header({ status: "signed-out" }, { status: "signed-out" });
  assert.match(guest, /href="\/get-started">Get Started<\/a>/);
  assert.match(guest, /href="\/sign-in"/);
  assert.match(guest, /href="\/how-it-works">How it works<\/a>/);
  assert.match(guest, /href="\/how-it-works\/gyms"/);
  assert.match(guest, /href="\/how-it-works\/coaches"/);
  assert.doesNotMatch(guest, /Become a coach|\/messages/);
  const unavailable = header(
    { status: "unavailable" },
    { status: "unavailable" },
  );
  assert.match(unavailable, /aria-label="Sign in"/);
  assert.match(unavailable, /href="\/sign-in"/);

  const session: AuthSessionSnapshot = {
    status: "signed-in",
    subject: "signed-in",
    email: "athlete@example.test",
    expiresAt: null,
  };
  const pendingCoach = header(authorizedActor("pending"), session);
  assert.match(pendingCoach, /Account menu for Daniel Park/);
  assert.match(pendingCoach, /href="\/messages"/);
  assert.doesNotMatch(pendingCoach, /Get Started/);

  for (const pathname of ["/", "/explore", "/sign-in"]) {
    const coach = header(authorizedActor("approved"), session, pathname);
    assert.match(coach, /Account menu for Daniel Park/);
    assert.match(coach, /href="\/messages"/);
    assert.doesNotMatch(coach, /Coach workspace/);
  }

  const pendingEnrollment = header({ status: "forbidden" }, session);
  assert.match(pendingEnrollment, /href="\/account"/);
  assert.doesNotMatch(pendingEnrollment, /Get Started/);
  assert.doesNotMatch(
    header({ status: "signed-out" }, { status: "recovery-required" }),
    /Get Started/,
  );
});

test("personal sessions are omitted from every unauthorized shell state", () => {
  const states = ["preview", "signed-out", "forbidden", "unavailable"] as const;
  for (const status of states) {
    assert.deepEqual(
      navigationForActor({ status }).map(({ href }) => href),
      PUBLIC_PATHS,
    );
  }
});

test("personal view shows My bookings, Communities and Settings for every account", () => {
  for (const status of [
    "not-applied",
    "pending",
    "rejected",
    "approved",
    "demo",
    "suspended",
  ] as const) {
    const actor = authorizedActor(status);
    for (const path of [
      "",
      "/sessions",
      "/sessions/groups",
      "/sessions/20200000-0000-4000-8000-000000000001",
      "/my-communities",
      "/settings",
    ]) {
      const expected = [
        { label: "My bookings", href: "/sessions" },
        { label: "Communities", href: "/my-communities" },
        { label: "Settings", href: "/settings" },
      ];
      assert.deepEqual(
        navigationForActor(actor, path, "athlete").map(({ label, href }) => ({
          label,
          href,
        })),
        expected,
      );
      assert.deepEqual(
        navigationForActor(actor, path),
        mobileNavigationForActor(actor, path),
      );
    }
  }
});

test("coach view exclusively exposes its existing authorized workspace", () => {
  for (const status of ["approved", "demo", "suspended"] as const) {
    for (const path of [
      "/coach",
      "/coach/get-started",
      "/coach/events/example",
      "/coach/marketing",
      "/coach/settings",
      "/coach/athletes",
      "/coach/athletes/example",
      "/profile/coach",
      "/profile/coach/edit",
    ]) {
      const expected = [
        { label: "Activities", href: "/coach/events" },
        { label: "Calendar", href: "/coach?view=schedule" },
        { label: "Appointments", href: "/coach/session-types" },
        { label: "Customers", href: "/coach/athletes" },
      ];
      if (status !== "suspended")
        expected.push(
          { label: "Marketing", href: "/coach/marketing" },
          { label: "Settings", href: "/coach/settings" },
        );
      assert.deepEqual(
        navigationForActor(authorizedActor(status), path).map(
          ({ label, href }) => ({ label, href }),
        ),
        expected,
      );
      assert.deepEqual(
        mobileNavigationForActor(authorizedActor(status), path).map(
          ({ label, href }) => ({ label, href }),
        ),
        expected,
      );
    }
  }
  for (const status of ["not-applied", "pending", "rejected"] as const) {
    assert.deepEqual(
      navigationForActor(authorizedActor(status), "/coach", "coach").map(
        ({ href }) => href,
      ),
      ["/sessions", "/my-communities", "/settings"],
    );
  }
});

test("workspace routes use exact segment boundaries without confusing public coaches", () => {
  assert.equal(isNavigationHrefActive("/coach", "/coach"), true);
  assert.equal(isNavigationHrefActive("/coach/events", "/coach"), true);
  assert.equal(isNavigationHrefActive("/coaches/daniel-park", "/coach"), false);
  const actor = authorizedActor("approved");
  for (const path of [
    "/coaches/daniel-park",
    "/coach-other",
    "/profile-other",
    "/profiles",
    "/sessions-other",
    "/my-communities-other",
  ]) {
    assert.deepEqual(
      navigationForActor(actor, path),
      navigationForActor(actor),
    );
  }
  assert.deepEqual(
    navigationForActor({ status: "signed-out" }, "/coach").map(
      ({ href }) => href,
    ),
    ["/"],
  );
});

test("public shell mode is restricted to the adopted marketplace routes", () => {
  for (const path of [
    "/",
    "/coming-soon/app",
    "/explore",
    "/events/group-00000000000040008000000000000001",
    "/coaches/daniel-park",
    "/how-it-works",
    "/how-it-works/gyms",
    "/how-it-works/coaches",
    "/privacy",
    "/get-started",
    "/sign-in",
    "/register",
    "/check-email",
    "/forgot-password",
    "/reset-password",
    "/complete-profile",
    "/auth/confirm",
  ]) {
    assert.equal(isPublicMarketplacePath(path), true, path);
  }
  assert.equal(
    shouldRenderMobileNavigation(authorizedActor("approved"), "/get-started"),
    false,
  );

  for (const path of [
    "/coaches",
    "/events",
    "/how-it-works/athletes",
    "/coming-soon",
    "/privacy/another-page",
    "/how-it-works/unknown",
    "/get-started/another-page",
    "/coaches/daniel-park/schedule",
    "/sessions/example-booking",
    "/sessions/groups",
    "/my-communities",
    "/events/example/nested",
    "/coach",
    "/profile",
    "/profile/coach",
  ]) {
    assert.equal(isPublicMarketplacePath(path), false, path);
  }
});

test("unauthorized mobile preview retains public navigation", () => {
  assert.deepEqual(
    mobileNavigationForActor({ status: "preview" }).map(({ href }) => href),
    ["/explore", "/profile"],
  );
});

test("guests keep discovery from Settings and use compact links in private workspaces", () => {
  const guest = { status: "signed-out" } as const;
  assert.deepEqual(
    navigationForActor(guest, "/settings").map(({ href }) => href),
    PUBLIC_PATHS,
  );
  for (const path of ["/coach/events", "/sessions/groups", "/my-communities"]) {
    assert.deepEqual(
      navigationForActor(guest, path).map(({ href }) => href),
      ["/"],
    );
    assert.deepEqual(
      mobileNavigationForActor(guest, path).map(({ href }) => href),
      [path === "/coach/events" ? "/" : "/explore", "/profile"],
    );
  }
});

test("workspace role label describes the view and preserves pending/suspended notices", () => {
  assert.equal(workspaceRoleLabel({ status: "signed-out" }), "MovX preview");
  assert.equal(
    workspaceRoleLabel(authorizedActor("not-applied")),
    "Personal workspace",
  );
  assert.equal(
    workspaceRoleLabel(authorizedActor("approved")),
    "Personal workspace",
  );
  assert.equal(
    workspaceRoleLabel(authorizedActor("approved"), "coach"),
    "Business workspace",
  );
  assert.equal(
    workspaceRoleLabel(authorizedActor("suspended"), "coach"),
    "Coach access limited",
  );
  assert.equal(
    workspaceRoleLabel(authorizedActor("pending")),
    "Coach application pending",
  );
});

test("personal Settings keeps the mobile bar and Account settings stays standalone", () => {
  assert.equal(
    shouldRenderMobileNavigation(authorizedActor("not-applied"), "/settings"),
    true,
  );
  assert.equal(
    shouldRenderMobileNavigation({ status: "signed-out" }, "/settings"),
    false,
  );
  assert.equal(
    shouldRenderMobileNavigation(authorizedActor("not-applied"), "/account"),
    false,
  );
});

test("standalone Profile classification uses exact segment boundaries", () => {
  for (const path of ["/profile", "/profile/coach", "/profile/security"])
    assert.equal(isProfilePath(path), true, path);
  for (const path of [
    "/profile-other",
    "/profiles",
    "/coaches/person",
    "/account",
    "/coach",
  ])
    assert.equal(isProfilePath(path), false, path);
});
