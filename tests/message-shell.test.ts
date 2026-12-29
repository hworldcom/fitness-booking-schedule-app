import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import { MessageShell } from "@/components/shell";
import type { CoachAccessStatus } from "@/domain/coaches";
import { gymChatHref, gymChatTarget } from "@/domain/gym-chat";
import { ChatUnavailable } from "@/features/messages/chat-unavailable";

function actor(coachAccessStatus: CoachAccessStatus): ActorSnapshot {
  return {
    status: "authorized",
    profile: {
      slug: "message-athlete",
      displayName: "Message Athlete",
      avatarUrl: null,
      coachPortraitUrl: null,
    },
    demoRun: { slug: "message-shell-test", name: "Message shell test" },
    role: "member",
    coachAccessStatus,
  };
}
function render(value: ActorSnapshot) {
  return renderToStaticMarkup(
    createElement(
      MessageShell,
      {
        actor: value,
        authControl: createElement("a", { href: "/sign-in" }, "Sign in"),
      },
      createElement("h1", null, "Conversation workspace"),
    ),
  );
}
test("dedicated messages keep an athlete return and personal account without ordinary workspace chrome", () => {
  for (const status of ["not-applied", "pending", "rejected"] as const) {
    const html = render(actor(status));
    assert.match(html, /href="\/sessions"/);
    assert.match(html, /href="\/account"/);
    assert.match(html, /aria-label="MovX Club home"/);
    assert.match(html, /href="#main-content"/);
    assert.match(html, /id="main-content"/);
    assert.match(html, /Conversation workspace/);
    assert.doesNotMatch(
      html,
      /href="\/coach"|href="\/explore"|How it works|demo-strip|<footer|authenticated-mobile-nav|authenticated-sidebar/,
    );
  }
});
test("coach-capable message accounts default to athlete view until a browser preference is chosen", () => {
  for (const status of ["approved", "demo", "suspended"] as const) {
    const html = render(actor(status));
    assert.match(html, /href="\/coach"/);
    assert.match(html, /aria-label="Back to My bookings"/);
    assert.match(html, />Switch to business<\/span>/);
    assert.match(html, /href="\/account"/);
    assert.match(html, /aria-label="Account menu for Message Athlete"/);
    assert.match(html, /href="\/sessions"/);
    assert.doesNotMatch(html, /href="[/]profile(?:[/]coach)?"/);
  }
});
test("unauthorized message shells expose sign-in and Home without fabricated private destinations", () => {
  for (const status of [
    "preview",
    "signed-out",
    "forbidden",
    "unavailable",
  ] as const) {
    const html = render({ status });
    assert.match(html, /href="\/sign-in"/);
    assert.match(html, /aria-label="MovX Club home"/);
    assert.doesNotMatch(
      html,
      /href="\/sessions"|href="\/coach"|href="\/account"|Message Athlete/,
    );
  }
});

test("chat recovery retries the same gym and visitor and preserves both through sign-in", () => {
  const gym = "09c3ef33-7854-40a3-ae7d-5f8a8cf80677";
  const member = "1658be39-7f66-4775-9808-e00899d32104";
  const target = gymChatTarget(gym.toUpperCase(), member);
  assert.deepEqual(target, { gymId: gym, memberId: member });
  assert.equal(gymChatTarget(gym, [member, member]), null);
  assert.equal(gymChatTarget(gym, "garbage"), null);
  const href = gymChatHref(target!.gymId, target!.memberId);
  const html = renderToStaticMarkup(createElement(ChatUnavailable, { href }));
  const destinations = Array.from(html.matchAll(/href="([^"]+)"/g), (match) =>
    match[1].replaceAll("&amp;", "&"),
  );
  assert.match(html, /Chat is temporarily unavailable/);
  assert.deepEqual(destinations, [
    href,
    `/sign-in?returnTo=${encodeURIComponent(href)}`,
  ]);
});
