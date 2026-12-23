import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HowItWorksStory } from "@/features/public/how-it-works";

const html = renderToStaticMarkup(createElement(HowItWorksStory));
const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

test("audience navigation has one link per focusable, labelled section", () => {
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.equal((html.match(/<nav\b/g) ?? []).length, 1);
  assert.match(html, /<nav[^>]+aria-label="On this page"/);
  for (const audience of ["athletes", "gyms", "coaches", "questions"]) {
    assert.equal(
      (html.match(new RegExp(`href="#${audience}"`, "g")) ?? []).length,
      1,
    );
    assert.match(
      html,
      new RegExp(
        `<section[^>]+id="${audience}"[^>]+tabindex="-1"[^>]+aria-labelledby="${audience}-title"`,
      ),
    );
    assert.match(html, new RegExp(`<h2 id="${audience}-title">`));
  }
  assert.match(text, /Your time\. Your coach\./);
  assert.match(text, /Find a community that fits/);
  assert.match(text, /join their communities from their profiles/);
  assert.match(text, /Private training/);
  assert.match(text, /Classes and events/);
});

test("athlete and host actions reach the discovery and application routes", () => {
  const links = [
    ...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g),
  ].map(([, href, label]) => ({
    href: href.replaceAll("&amp;", "&"),
    label: label.replace(/<[^>]*>/g, "").trim(),
  }));
  for (const [label, href] of [
    ["Find a coach", "/explore/communities"],
    ["Explore communities", "/explore/communities"],
    ["Browse classes and events", "/explore?format=group&format=event"],
    ["Find classes and events", "/explore?format=group&format=event"],
    ["Create a community", "/create-community"],
    ["Connect Google Calendar", "/account?section=connected-calendars"],
  ])
    assert.deepEqual(
      links.find((link) => link.label === label),
      { label, href },
    );
  assert.doesNotMatch(
    html,
    /data-preview|<dialog|<button|Design preview|TRY THE PREVIEW|\/sessions\/(calendar|routine)/,
  );
});

test("booking guidance distinguishes gym reservations from coach group approval", () => {
  assert.match(
    text,
    /A gym class reservation confirms immediately when there’s space/,
  );
  assert.match(
    text,
    /For a coach-led class or event, registration holds a place while the coach reviews it/,
  );
  assert.match(
    text,
    /confirms the session separately once it reaches the minimum number of approved participants/,
  );
  assert.match(
    text,
    /If the deadline passes without confirmation, the session shows as Not confirmed/,
  );
  assert.match(
    text,
    /Some coach-led classes and events are for approved community members/,
  );
  assert.match(text, /Class sizes vary/);
  assert.match(text, /choose a smaller class and check its maximum group size/);
  assert.doesNotMatch(text, /\b100\b|instant booking|every group is small/i);
});

test("native FAQs expose payment, cancellation and confirmation guidance without client state", () => {
  assert.equal((html.match(/<details>/g) ?? []).length, 6);
  assert.equal((html.match(/<summary>/g) ?? []).length, 6);
  assert.match(
    text,
    /A private session is confirmed when the coach accepts your request/,
  );
  assert.match(text, /pay the gym or coach directly at the venue/);
  assert.match(
    text,
    /cancel a confirmed private session or gym class reservation/,
  );
  assert.match(text, /leave a coach-led class or event/);
});
