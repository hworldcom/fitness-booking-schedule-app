import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AthleteGuide, HostGuide } from "@/features/public/how-it-works";

const gyms = renderToStaticMarkup(
  createElement(HostGuide, { audience: "gyms" }),
);
const coaches = renderToStaticMarkup(
  createElement(HostGuide, { audience: "coaches" }),
);
const html = renderToStaticMarkup(createElement(AthleteGuide));
const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

function linksIn(page: string) {
  return [...page.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(
    ([, href, label]) => ({
      href: href.replaceAll("&amp;", "&"),
      label: label.replace(/<[^>]*>/g, "").trim(),
    }),
  );
}

test("athlete guide leads with discovery actions and explains the benefits", () => {
  assert.match(text, /Find training and book your spot/);
  assert.match(text, /Find training nearby/);
  assert.match(text, /Find free sessions/);
  assert.match(text, /Keep bookings in one place/);
  assert.match(text, /Stay connected between sessions/);
  assert.match(
    text,
    /Start in Explore or open a booking link from your gym or coach/,
  );
  assert.match(text, /see and register for their member-only events/);
  assert.match(
    text,
    /Community offers we’re exploring A coach could offer followers a free spot at an introductory workshop or set aside a few discounted places for approved community members/,
  );
  assert.deepEqual(linksIn(html).slice(0, 4), [
    {
      label: "Browse classes and events",
      href: "/explore?format=group&format=event",
    },
    { label: "Explore communities", href: "/explore/communities" },
    { label: "Booking questions", href: "#questions" },
    {
      label: "Browse free sessions",
      href: "/explore?format=group&format=event&max=0",
    },
  ]);
  assert.doesNotMatch(html, /Apply as a gym|Apply as a coach/);
  for (const fragment of ["gyms", "coaches", "athletes", "questions"]) {
    assert.match(html, new RegExp(`id="${fragment}"`));
  }
});

test("host guides have distinct application paths and the athlete FAQ has its settings link", () => {
  assert.match(gyms, /Run your gym’s schedule/);
  assert.match(gyms, /assign instructors/);
  assert.doesNotMatch(gyms, /Run your coaching business|<details>/);
  assert.match(coaches, /Run your coaching business/);
  assert.match(coaches, /Publish training events/);
  assert.doesNotMatch(coaches, /Run your gym’s schedule|<details>/);

  for (const page of [gyms, coaches, html]) {
    assert.equal((page.match(/<h1\b/g) ?? []).length, 1);
    assert.doesNotMatch(
      page,
      /data-preview|<dialog|<button|Design preview|TRY THE PREVIEW|\/sessions\/(calendar|routine)/,
    );
  }

  for (const [page, label, href] of [
    [gyms, "Apply as a gym", "/create-community/gym"],
    [coaches, "Apply as a coach", "/create-community/coach"],
    [html, "Connect Google Calendar", "/account?section=connected-calendars"],
  ]) {
    assert.deepEqual(
      linksIn(page).find((link) => link.label === label),
      { label, href },
    );
  }
});

test("booking guidance distinguishes gym reservations from coach group approval", () => {
  assert.match(
    text,
    /A reservation for a gym class or event confirms immediately when there’s space/,
  );
  assert.match(
    text,
    /For a coach-led event, registration holds a place while the coach reviews it/,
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
    /Once a coach approves your membership, you can see and register for their member-only events/,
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
  assert.match(text, /cancel a gym reservation or confirmed private session/);
  assert.match(text, /leave a coach-led event/);
});
