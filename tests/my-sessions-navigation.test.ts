import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MySessionsHeading,
  MySessionsNavigation,
} from "@/features/profile/my-sessions-navigation";

for (const active of ["calendar", "routine", "private", "group"] as const) {
  test(`${active} view exposes its planning or booking routes and only its own current-page state`, () => {
    const html = renderToStaticMarkup(
      createElement(MySessionsNavigation, { active }),
    );
    assert.match(html, /<nav[^>]+aria-label="Session type"/);
    const links = [...html.matchAll(/<a\b([^>]+)>(.*?)<\/a>/g)];
    assert.equal(links.length, 2);
    assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1);
    const booking = active === "private" || active === "group";
    const types = booking ? ["private", "group"] : ["calendar", "routine"];
    const routes = booking
      ? ["/sessions", "/sessions/groups"]
      : ["/sessions/calendar", "/sessions/routine"];
    const labels = booking
      ? ["Private sessions", "Group sessions"]
      : ["Calendar", "Plan routine"];
    for (const [index, href] of routes.entries()) {
      const [, attributes, content] = links[index];
      assert.ok(attributes.includes(`href="${href}"`));
      assert.equal(
        attributes.includes('aria-current="page"'),
        index === types.indexOf(active),
      );
      assert.ok(content.includes(labels[index]));
    }
    assert.doesNotMatch(html, /role="tab/);
  });

  test(`${active} heading names the active workspace and retains its tabs`, () => {
    const html = renderToStaticMarkup(
      createElement(MySessionsHeading, { active }),
    );
    assert.ok(
      html.includes(
        `<h1>${active === "private" || active === "group" ? "My bookings" : "My training"}</h1>`,
      ),
    );
    assert.match(html, /aria-label="Session type"/);
  });
}
