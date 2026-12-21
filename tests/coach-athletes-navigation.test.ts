import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { jsx } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { AuthSessionProvider } from "@/auth/client/session-provider";
import { ActorProvider } from "@/auth/client/actor-provider";
import { coachAthletesSection } from "@/domain/coach-athletes-navigation";
import { CoachAthletesWorkspace } from "@/features/coaches/coach-athletes-workspace";
import {
  connectionSectionsForView,
  isConnectionListView,
} from "@/features/connections/connection-model";

function renderWorkspace(props: Parameters<typeof CoachAthletesWorkspace>[0]) {
  return renderToStaticMarkup(
    jsx(AuthSessionProvider, {
      initialSession: { status: "signed-out" },
      children: jsx(ActorProvider, {
        initialActor: { status: "signed-out" },
        children: createElement(
          CoachAthletesWorkspace,
          props,
          "Selected panel",
        ),
      }),
    }),
  );
}

test("Customers keeps the default and legacy request keys and maps all directory sections", () => {
  assert.equal(coachAthletesSection("requests"), "requests");
  assert.equal(coachAthletesSection("members"), "members");
  assert.equal(coachAthletesSection("attendees"), "attendees");
  assert.equal(coachAthletesSection("followers"), "followers");
  assert.equal(coachAthletesSection("membership"), "membership");
  assert.equal(coachAthletesSection("external"), "external");
  assert.equal(coachAthletesSection(undefined, "external"), "external");
  for (const value of [
    undefined,
    "connected",
    "unknown",
    ["requests", "requests"],
  ])
    assert.equal(coachAthletesSection(value), "connected");
  for (const view of ["all", "connected", "requests"])
    assert.equal(isConnectionListView(view), true);
  for (const view of [undefined, "external", ["requests"], null, {}])
    assert.equal(isConnectionListView(view), false);
  assert.deepEqual(connectionSectionsForView("connected"), ["accepted"]);
  assert.deepEqual(connectionSectionsForView("requests"), [
    "incoming",
    "outgoing",
    "history",
  ]);
  assert.deepEqual(connectionSectionsForView(), [
    "accepted",
    "incoming",
    "outgoing",
    "history",
  ]);
});

test("Customers preserves community review, section selection and pending-save navigation fences", () => {
  for (const active of ["connected", "external", "members"] as const) {
    const html = renderWorkspace({ active });
    assert.deepEqual(
      [...html.matchAll(/href="([^"]+)"/g)].map((x) => x[1]),
      [
        ...(active === "members" ? [] : ["/coach/athletes?section=members"]),
        "/coach/athletes",
        "/coach/athletes?section=attendees",
        "/coach/athletes?section=followers",
        "/coach/athletes?section=membership",
        "/coach/athletes?section=external",
      ],
    );
    assert.equal(
      (html.match(/aria-current="page"/g) ?? []).length,
      active === "members" ? 0 : 1,
    );
    assert.equal((html.match(/<h1>/g) ?? []).length, 1);
    assert.ok(html.includes("Community followers"));
    assert.ok(html.includes("Coming soon"));
    assert.doesNotMatch(html, /Connection requests/);
    assert.doesNotMatch(html, /Connected athletes|>External athletes</);
  }
  const blocked = renderWorkspace({
    active: "external",
    navigationDisabled: true,
  });
  assert.equal((blocked.match(/aria-disabled="true"/g) ?? []).length, 6);
  assert.equal((blocked.match(/tabindex="-1"/g) ?? []).length, 6);
});
