import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { jsx } from "react/jsx-runtime";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import { AuthSessionProvider } from "@/auth/client/session-provider";
import { SIGNED_OUT_AUTH_SESSION } from "@/auth/contracts";
import { AccountMenu } from "@/components/account-menu";
import {
  hasCoachWorkspace,
  resolveWorkspaceView,
  workspaceHref,
} from "@/auth/workspace-view";
import type { CoachAccessStatus } from "@/domain/coaches";

function actor(coachAccessStatus: CoachAccessStatus): ActorSnapshot {
  return {
    status: "authorized",
    profile: {
      slug: "menu-athlete",
      displayName: "Menu Athlete",
      avatarUrl: null,
      coachPortraitUrl: null,
    },
    demoRun: { slug: "menu-test", name: "Menu test" },
    role: "member",
    coachAccessStatus,
  };
}
function render(value: ActorSnapshot, pathname = "/") {
  return renderToStaticMarkup(
    createElement(AccountMenu, { actor: value, pathname }),
  );
}

test("account dropdown exposes no private identity or links to unauthorized actors", () => {
  for (const status of [
    "preview",
    "signed-out",
    "forbidden",
    "unavailable",
  ] as const)
    assert.equal(render({ status }), "");
});

test("dropdown uses the workspace name for the selected capability-bounded view", () => {
  for (const status of [
    "not-applied",
    "pending",
    "rejected",
    "approved",
    "demo",
    "suspended",
  ] as const) {
    const value = actor(status);
    for (const path of [
      "/",
      "/sessions/groups",
      "/coach",
      "/profile",
      "/profile/coach",
    ]) {
      const view = resolveWorkspaceView(value, path);
      const html = render(value, path);
      assert.match(
        html,
        /<button[^>]*aria-label="Account menu for Menu Athlete"/,
      );
      assert.match(html, /aria-expanded="false"/);
      const controlled = /aria-controls="([^"]+)"/.exec(html)?.[1];
      assert.ok(controlled);
      assert.ok(
        html.includes(
          `id="${controlled}" class="account-menu-panel" hidden=""`,
        ),
      );
      assert.deepEqual(
        [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]),
        [
          workspaceHref(view),
          "/account",
          ...(hasCoachWorkspace(value)
            ? [
                path === "/profile/coach"
                  ? "/profile"
                  : path === "/profile" && status !== "suspended"
                    ? "/profile/coach"
                    : workspaceHref(view === "coach" ? "athlete" : "coach"),
              ]
            : []),
        ],
      );
      assert.doesNotMatch(html, />Profile<\/span>/);
      assert.match(
        html,
        view === "coach" ? />Studio<\/span>/ : />My MovX<\/span>/,
      );
      assert.match(html, />Account settings<\/span>/);
      assert.match(
        html,
        /<button type="button" class="account-menu-link" aria-disabled="false">.*>Log out<\/span><\/button>/,
      );
      assert.doesNotMatch(html, /My training|role="menu"|role="menuitem"/);
      if (hasCoachWorkspace(value)) {
        assert.match(
          html,
          view === "coach"
            ? />Business workspace<\/span>/
            : />Personal workspace<\/span>/,
        );
        assert.match(
          html,
          view === "coach"
            ? />Switch to personal<\/span>/
            : />Switch to business<\/span>/,
        );
      } else {
        assert.doesNotMatch(html, /Switch to|href="\/coach"/);
      }
      if (path === "/coach" && view === "coach")
        assert.match(html, /aria-current="page"[^>]*href="\/coach"/);
    }
  }
});

test("coach and personal menus remove the Profile shortcut while keeping view switching", () => {
  const hrefs = (html: string) =>
    [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  for (const status of ["approved", "demo"] as const) {
    assert.deepEqual(hrefs(render(actor(status), "/coach")), [
      "/coach",
      "/account",
      "/sessions",
    ]);
    assert.deepEqual(hrefs(render(actor(status), "/profile/coach")), [
      "/coach",
      "/account",
      "/profile",
    ]);
    assert.deepEqual(hrefs(render(actor(status), "/profile")), [
      "/sessions",
      "/account",
      "/profile/coach",
    ]);
  }
  assert.deepEqual(hrefs(render(actor("suspended"), "/profile")), [
    "/sessions",
    "/account",
    "/coach",
  ]);
});

test("the Studio account link opens the coach workspace directly with the pilot enabled", () => {
  const studioHref =
    "https://studio-uat.movx.club/auth/studio/start?returnTo=%2Fstudio";
  const uat = "https://uat.movx.club";
  const menu = (pathname: string, studioCanonicalOrigin?: string) =>
    renderToStaticMarkup(
      jsx(AuthSessionProvider, {
        initialSession: SIGNED_OUT_AUTH_SESSION,
        studioHref,
        studioCanonicalOrigin,
        children: createElement(AccountMenu, {
          actor: actor("demo"),
          pathname,
        }),
      }),
    );

  assert.match(menu("/coach"), /href="\/coach"[^>]*>.*?<span>Studio<\/span>/);
  assert.doesNotMatch(menu("/coach"), /\/auth\/studio\/start/);
  assert.match(
    menu("/studio", uat),
    /href="https:\/\/uat\.movx\.club\/coach"[^>]*>.*?<span>Studio<\/span>/,
  );
  assert.ok(menu("/sessions").includes(`href="${studioHref}"`));
});

test("account trigger preserves private-avatar preference, portrait fallback, initials and escaped identity", () => {
  const value = actor("approved");
  assert.equal(value.status, "authorized");
  if (value.status !== "authorized") return;
  const portrait = "/images/coaches/daniel-park.webp";
  const own = "/api/profile/avatar?v=2026-10-17T12%3A00%3A00Z";
  const uploaded = render({
    ...value,
    profile: { ...value.profile, avatarUrl: own, coachPortraitUrl: portrait },
  });
  assert.ok(uploaded.includes(`src="${own}"`));
  assert.ok(!uploaded.includes(portrait));
  assert.ok(
    render({
      ...value,
      profile: { ...value.profile, coachPortraitUrl: portrait },
    }).includes(`src="${portrait}"`),
  );
  assert.match(render(value), />MA<\/span>/);
  const escaped = render({
    ...value,
    profile: { ...value.profile, displayName: '<script>"Name"</script>' },
  });
  assert.doesNotMatch(escaped, /<script>/);
  assert.match(escaped, /&lt;script&gt;/);
});
